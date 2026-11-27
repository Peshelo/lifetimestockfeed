"""Generated PDF reports: build on demand, list, download. Role-scoped end to end."""
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..database import get_db
from ..deps import client_ip, get_current_user
from ..models import HQ_ROLES, GeneratedReport, User
from ..report_kinds import KINDS, allowed_kinds, generate
from ..services import audit

router = APIRouter(prefix="/reports", tags=["pdf reports"])


class GenerateIn(BaseModel):
    kind: str = Field(max_length=32)
    params: dict[str, Any] = {}
    with_ai: bool = True


@router.get("/kinds")
def kinds(user: User = Depends(get_current_user)):
    return {"kinds": allowed_kinds(user)}


@router.post("/generate")
def generate_report(body: GenerateIn, request: Request, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    if body.kind not in KINDS:
        raise HTTPException(400, "Unknown report kind")
    rec = generate(db, user, body.kind, body.params, body.with_ai, source="page")
    audit(db, user, "report.generated", "report", rec["id"], f"{rec['title']} generated ({rec['pages']} pages{', AI commentary' if rec['ai_used'] else ''})", details={"kind": body.kind, "params": body.params}, branch_id=None if user.role in HQ_ROLES else user.branch_id, ip=client_ip(request))
    db.commit()
    return rec


def _visible(rec: GeneratedReport, user: User) -> bool:
    if rec.user_id == user.id:
        return True
    if user.role in HQ_ROLES:
        return True
    return False


@router.get("/files")
def list_files(limit: int = 30, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    stmt = select(GeneratedReport).order_by(GeneratedReport.created_at.desc()).limit(min(limit, 200))
    if user.role not in HQ_ROLES:
        stmt = stmt.where(GeneratedReport.user_id == user.id)
    rows = db.scalars(stmt).all()
    return [{"id": r.id, "kind": r.kind, "title": r.title, "filename": r.filename, "pages": r.pages, "size_bytes": r.size_bytes, "ai_used": r.ai_used, "source": r.source, "created_at": r.created_at, "href": f"/api/reports/files/{r.id}/download", "params": r.params} for r in rows]


@router.get("/files/{report_id}/download")
def download(report_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    rec = db.get(GeneratedReport, report_id)
    if not rec or not _visible(rec, user):
        raise HTTPException(404, "Report not found")
    p = Path(rec.path)
    if not p.exists():
        raise HTTPException(410, "The report file is no longer available; generate it again")
    return FileResponse(p, media_type="application/pdf", filename=rec.filename, headers={"Content-Disposition": f'attachment; filename="{rec.filename}"'})
