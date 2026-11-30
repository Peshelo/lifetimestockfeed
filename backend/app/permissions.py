"""Central access policy, enforced twice:

1. In every router through dependencies (`require_admin`, scoping to the user's branch, etc.).
2. Here, as an ASGI middleware that checks the bearer token's role against a path/method policy table before the
   request reaches any router. A request that fails the policy is refused with 403, written to the audit trail as
   `security.denied`, and broadcast to Head Office so repeated attempts show up as a violation.

The policy table is also what the frontend uses (via /api/auth/permissions) to decide which links to show, so the
menu, the route guard and the API agree by construction.
"""
from __future__ import annotations

import json
import logging
import re
from typing import Any

import jwt

from .models import Role
from .security import decode_token

log = logging.getLogger("brms.security")

ALL = {Role.branch_user, Role.reviewer, Role.management, Role.admin}
HQ = {Role.reviewer, Role.management, Role.admin}
WRITERS = {Role.branch_user, Role.reviewer, Role.admin}   # everyone except read-only management
FINANCE = {Role.reviewer, Role.admin}
ADMIN = {Role.admin}

# (method regex, path regex, allowed roles, label). First match wins. Paths are matched after the /api prefix.
POLICY: list[tuple[str, str, set[Role], str]] = [
    # public / own-account
    ("GET|POST", r"^/(auth/login|setup.*|branding.*|health)$", ALL, "public"),
    ("GET|POST", r"^/auth/(me|change-password|permissions|logout)$", ALL, "account"),
    # administration
    (".*", r"^/security(/.*)?$", ADMIN, "security administration"),
    (".*", r"^/users(/.*)?$", ADMIN, "user administration"),
    (".*", r"^/api-keys(/.*)?$", ADMIN, "API keys"),
    (".*", r"^/organisation(/.*)?$", ADMIN, "organisation settings"),
    ("PATCH|POST|PUT|DELETE", r"^/config$", ADMIN, "configuration"),
    ("POST|PATCH|DELETE", r"^/branches(/.*)?$", ADMIN, "branch administration"),
    (".*", r"^/imports(/.*)?$", FINANCE, "import centre"),
    ("POST|DELETE", r"^/rates(/.*)?$", FINANCE, "exchange rate capture"),
    # inventory
    ("POST|PATCH|DELETE", r"^/inventory/(products|production)(/.*)?$", FINANCE, "catalogue and production"),
    ("POST", r"^/inventory/transfers$", FINANCE, "stock dispatch"),
    ("POST", r"^/inventory/transfers/\d+/cancel$", FINANCE, "stock dispatch"),
    ("GET", r"^/inventory/production(/.*)?$", HQ, "production records"),
    ("POST|PATCH|DELETE", r"^/inventory(/.*)?$", WRITERS, "stock changes"),
    # point of sale
    ("POST|PATCH|DELETE", r"^/(sales|customers|stockouts|pos|quotations)(/.*)?$", WRITERS, "point of sale"),
    # revenue submissions and review
    ("POST|PATCH|DELETE", r"^/submissions/\d+/(approve|query|return|reconcile)$", FINANCE, "review actions"),
    ("POST", r"^/submissions/\d+/reopen$", ADMIN, "reopen approved return"),
    ("POST|PATCH|DELETE", r"^/submissions(/.*)?$", WRITERS, "revenue capture"),
    # reporting and analytics are read-style even when POSTed (report generation, scenario simulation, assistant)
    (".*", r"^/(reports|analytics|ai|notifications|dashboard|audit|scenario)(/.*)?$", ALL, "reporting"),
    # everything else: any signed-in user may read; writes need a writer role
    ("GET|HEAD|OPTIONS", r".*", ALL, "read"),
    (".*", r".*", WRITERS, "write"),
]

_COMPILED = [(re.compile(f"^(?:{m})$", re.I), re.compile(p), roles, label) for m, p, roles, label in POLICY]


def allowed(role: Role, method: str, path: str) -> tuple[bool, str]:
    """path is relative to /api (e.g. '/users/3')."""
    for m, p, roles, label in _COMPILED:
        if m.match(method) and p.match(path):
            return role in roles, label
    return False, "no policy"


def permissions_for(role: Role) -> dict[str, bool]:
    """Coarse capability flags the frontend uses for navigation and route guards."""
    return {
        "dashboard": True, "submissions": True, "analytics": True, "reports": True, "audit": True,
        "review": role in FINANCE, "reopen": role == Role.admin, "capture_revenue": role in WRITERS,
        "pos": role in WRITERS, "quotations": True, "customers": True, "inventory": True, "dispatch": role in FINANCE, "production": role in FINANCE, "receive_stock": role in WRITERS,
        "rates": role in FINANCE, "imports": role in FINANCE, "admin": role == Role.admin, "security": role == Role.admin, "board_pack": role in HQ, "pos_integration": role in HQ and role != Role.management,
        "head_office": role in HQ, "read_only": role == Role.management,
    }


class PermissionMiddleware:
    """Pure ASGI middleware: decodes the bearer token (no database) and applies POLICY to /api requests."""

    def __init__(self, app, api_prefix: str = "/api"):
        self.app = app
        self.prefix = api_prefix

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http" or not scope["path"].startswith(self.prefix + "/"):
            return await self.app(scope, receive, send)
        method = scope["method"].upper()
        if method == "OPTIONS":
            return await self.app(scope, receive, send)
        path = scope["path"][len(self.prefix):]
        if path.startswith("/docs") or path.startswith("/redoc") or path.startswith("/openapi"):
            return await self.app(scope, receive, send)
        headers = {k.decode().lower(): v.decode() for k, v in scope.get("headers", [])}
        auth = headers.get("authorization", "")
        if not auth.lower().startswith("bearer "):
            # API keys and anonymous calls are authorised by the routers themselves
            return await self.app(scope, receive, send)
        try:
            payload = decode_token(auth[7:].strip())
            role = Role(payload.get("role"))
        except (jwt.PyJWTError, ValueError):
            return await self.app(scope, receive, send)  # the router returns the proper 401
        ok, label = allowed(role, method, path)
        if ok:
            return await self.app(scope, receive, send)
        client = scope.get("client")
        ip = headers.get("x-forwarded-for", "").split(",")[0].strip() or (client[0] if client else None)
        await self._record(payload, role, method, path, label, ip)
        body = json.dumps({"detail": f"Your role ({role.value.replace('_', ' ')}) is not permitted to use {label}. This attempt has been recorded."}).encode()
        await send({"type": "http.response.start", "status": 403, "headers": [(b"content-type", b"application/json"), (b"content-length", str(len(body)).encode())]})
        await send({"type": "http.response.body", "body": body})

    async def _record(self, payload: dict[str, Any], role: Role, method: str, path: str, label: str, ip: str | None) -> None:
        import asyncio

        def _write():
            from .database import SessionLocal
            from .models import User
            from .services import audit, publish

            with SessionLocal() as db:
                user = db.get(User, int(payload.get("sub", 0))) if payload.get("sub") else None
                audit(db, user, "security.denied", "security", None, f"{user.full_name if user else 'Unknown user'} ({role.value}) was refused {method} {path} ({label})",
                      details={"method": method, "path": path, "policy": label, "role": role.value}, branch_id=user.branch_id if user else None, ip=ip)
                db.commit()
                publish("security.violation", {"user": user.full_name if user else "Unknown", "role": role.value, "method": method, "path": path, "policy": label, "ip": ip})

        try:
            await asyncio.to_thread(_write)
        except Exception:  # never let logging break the response
            log.exception("Could not record denied request")
