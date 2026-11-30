import hashlib
from typing import Iterable

import jwt
from fastapi import Depends, Header, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select
from sqlalchemy.orm import Session

from .database import get_db
from .models import HQ_ROLES, REVIEW_ROLES, ApiKey, Role, User
from .security import decode_token

bearer = HTTPBearer(auto_error=False)


def get_current_user(
    creds: HTTPAuthorizationCredentials | None = Depends(bearer),
    db: Session = Depends(get_db),
) -> User:
    if creds is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Not authenticated")
    try:
        payload = decode_token(creds.credentials)
    except jwt.ExpiredSignatureError:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Session expired, please sign in again")
    except jwt.PyJWTError:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Invalid token")
    user = db.get(User, int(payload["sub"]))
    if user is None or not user.active:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Account not available")
    if int(payload.get("tv", 0)) != int(user.token_version or 0):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Your session was ended by an administrator. Please sign in again")
    if user.locked_until is not None:
        from .services import utcnow_aware

        lu = user.locked_until if user.locked_until.tzinfo else user.locked_until.replace(tzinfo=__import__("datetime").timezone.utc)
        if lu > utcnow_aware():
            raise HTTPException(status.HTTP_401_UNAUTHORIZED, "This account is locked. Contact your administrator")
    return user


def require_roles(roles: Iterable[Role]):
    allowed = set(roles)

    def _dep(user: User = Depends(get_current_user)) -> User:
        if user.role not in allowed:
            raise HTTPException(status.HTTP_403_FORBIDDEN, "You do not have permission for this action")
        return user

    return _dep


require_hq = require_roles(HQ_ROLES)
require_reviewer = require_roles(REVIEW_ROLES)
require_admin = require_roles({Role.admin})
require_branch_user = require_roles({Role.branch_user})


def client_ip(request: Request) -> str | None:
    fwd = request.headers.get("x-forwarded-for")
    if fwd:
        return fwd.split(",")[0].strip()
    return request.client.host if request.client else None


# ---------------- API keys for integrations ----------------
def hash_api_key(secret: str) -> str:
    return hashlib.sha256(secret.encode("utf-8")).hexdigest()


def get_api_key(
    x_api_key: str | None = Header(default=None, alias="X-API-Key"),
    db: Session = Depends(get_db),
) -> ApiKey:
    if not x_api_key:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Missing X-API-Key header")
    key = db.scalars(select(ApiKey).where(ApiKey.key_hash == hash_api_key(x_api_key.strip()))).first()
    if key is None or key.revoked_at is not None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Invalid or revoked API key")
    from .services import utcnow_aware

    if key.expires_at and key.expires_at < utcnow_aware():
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "API key has expired")
    return key


def require_scope(scope: str):
    def _dep(key: ApiKey = Depends(get_api_key)) -> ApiKey:
        if scope not in (key.scopes or []) and "*" not in (key.scopes or []):
            raise HTTPException(status.HTTP_403_FORBIDDEN, f"API key lacks the '{scope}' scope")
        return key

    return _dep


class Principal:
    """Either a signed-in user or an integration key. Used by endpoints that accept both."""

    def __init__(self, user: User | None = None, api_key: ApiKey | None = None):
        self.user = user
        self.api_key = api_key

    @property
    def display_name(self) -> str:
        if self.user:
            return self.user.full_name
        return f"API key {self.api_key.name}" if self.api_key else "System"


def user_or_api_key(
    creds: HTTPAuthorizationCredentials | None = Depends(bearer),
    x_api_key: str | None = Header(default=None, alias="X-API-Key"),
    db: Session = Depends(get_db),
) -> Principal:
    if x_api_key:
        return Principal(api_key=get_api_key(x_api_key, db))
    if creds:
        return Principal(user=get_current_user(creds, db))
    raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Provide a bearer token or X-API-Key")
