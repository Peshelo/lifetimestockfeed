import asyncio
import logging
from contextlib import asynccontextmanager

import jwt
from fastapi import FastAPI, Query, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import select

from .config import settings
from .database import Base, SessionLocal, engine
from .models import User
from .migrate import ensure_schema
from .permissions import PermissionMiddleware
from .routers import activity, admin, ai as ai_router, analytics, auth, dashboard, imports, inventory, pdfreports, pos, quotations, reports, sales, security as security_router, setup, submissions
from .security import decode_token
from .seed import seed
from .services import today_local
from .tasks import overdue_monitor
from .ws import Client, hub

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
log = logging.getLogger("brms")


@asynccontextmanager
async def lifespan(app: FastAPI):
    ensure_schema(engine)
    with SessionLocal() as db:
        fresh = db.scalar(select(User.id).limit(1)) is None
        if fresh and settings.demo_seed:
            seed(db)
            log.info("Empty database: demo data loaded because BRMS_DEMO_SEED=true")
        elif fresh:
            log.info("Empty database: open the app to run the setup wizard")
    hub.bind_loop(asyncio.get_running_loop())
    monitor = asyncio.create_task(overdue_monitor())
    log.info("%s ready (AI analyst: %s)", settings.app_name, settings.openai_model if settings.openai_api_key else "disabled")
    yield
    monitor.cancel()


app = FastAPI(
    title=settings.app_name,
    version="2.0.0",
    description="REST and WebSocket API for branch revenue submission, review, consolidation, POS integration and analytics. "
                "Integrations authenticate with an `X-API-Key` header (create keys under Administration); users authenticate with a bearer token from `/api/auth/login`.",
    lifespan=lifespan,
    docs_url="/api/docs",
    redoc_url="/api/redoc",
    openapi_url="/api/openapi.json",
)
app.add_middleware(PermissionMiddleware)
app.add_middleware(CORSMiddleware, allow_origins=settings.cors_origins, allow_credentials=True, allow_methods=["*"], allow_headers=["*"], expose_headers=["Content-Disposition"])

for r in (setup.router, auth.router, admin.router, submissions.router, pos.router, sales.router, quotations.router, inventory.router, security_router.router, dashboard.router, reports.router, imports.router, pdfreports.router, analytics.router, ai_router.router, activity.router):
    app.include_router(r, prefix="/api")


@app.get("/api/health")
def health():
    return {"status": "ok", "today": str(today_local()), "presence": hub.presence(), "version": app.version}


@app.websocket("/ws")
async def websocket_endpoint(ws: WebSocket, token: str = Query(...)):
    try:
        payload = decode_token(token)
    except jwt.PyJWTError:
        await ws.close(code=4401)
        return
    with SessionLocal() as db:
        user = db.get(User, int(payload["sub"]))
        if user is None or not user.active or int(payload.get("tv", 0)) != int(user.token_version or 0):
            await ws.close(code=4403)
            return
        client = Client(ws=ws, user_id=user.id, role=user.role, branch_id=user.branch_id, name=user.full_name)
    await hub.connect(client)
    try:
        await ws.send_json({"event": "hello", "data": {"user": client.name, "presence": hub.presence()}})
        while True:
            msg = await ws.receive_text()
            if msg == "ping":
                await ws.send_text('{"event":"pong"}')
    except WebSocketDisconnect:
        pass
    finally:
        await hub.disconnect(ws)
