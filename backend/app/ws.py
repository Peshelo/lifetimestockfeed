"""Real-time hub. Every mutation publishes an event; connected browsers receive it over WebSocket.

Branch users only receive events for their own branch (plus system-wide events);
Head Office users receive everything.
"""
import asyncio
import json
import logging
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any

from fastapi import WebSocket

from .models import HQ_ROLES, Role

log = logging.getLogger("brms.ws")


@dataclass
class Client:
    ws: WebSocket
    user_id: int
    role: Role
    branch_id: int | None
    name: str
    connected_at: datetime = field(default_factory=lambda: datetime.now(timezone.utc))


class Hub:
    def __init__(self) -> None:
        self._clients: dict[int, Client] = {}
        self._lock = asyncio.Lock()
        self._loop: asyncio.AbstractEventLoop | None = None
        self._seq = 0

    def bind_loop(self, loop: asyncio.AbstractEventLoop) -> None:
        self._loop = loop

    async def connect(self, client: Client) -> None:
        await client.ws.accept()
        async with self._lock:
            self._clients[id(client.ws)] = client
        await self._broadcast_presence()

    async def disconnect(self, ws: WebSocket) -> None:
        async with self._lock:
            self._clients.pop(id(ws), None)
        await self._broadcast_presence()

    def presence(self) -> dict[str, Any]:
        branches = sorted({c.branch_id for c in self._clients.values() if c.branch_id is not None})
        hq = sum(1 for c in self._clients.values() if c.role in HQ_ROLES)
        return {"connections": len(self._clients), "branches_online": branches, "head_office_online": hq}

    async def _broadcast_presence(self) -> None:
        await self.publish("presence", self.presence(), branch_id=None)

    async def publish(self, event: str, payload: dict[str, Any], branch_id: int | None = None) -> None:
        """Send an event to every interested client. branch_id=None means everyone."""
        self._seq += 1
        message = json.dumps(
            {"seq": self._seq, "event": event, "at": datetime.now(timezone.utc).isoformat(), "branch_id": branch_id, "data": payload},
            default=str,
        )
        async with self._lock:
            clients = list(self._clients.values())
        stale: list[WebSocket] = []
        for c in clients:
            if branch_id is not None and c.role not in HQ_ROLES and c.branch_id != branch_id:
                continue
            try:
                await c.ws.send_text(message)
            except Exception:  # client went away mid-send
                stale.append(c.ws)
        for ws in stale:
            async with self._lock:
                self._clients.pop(id(ws), None)

    def publish_threadsafe(self, event: str, payload: dict[str, Any], branch_id: int | None = None) -> None:
        """Called from synchronous request handlers running in the thread pool."""
        if self._loop is None:
            return
        asyncio.run_coroutine_threadsafe(self.publish(event, payload, branch_id), self._loop)


hub = Hub()
