"""Minimal forward-only schema upkeep for SQLite and PostgreSQL without Alembic:
creates missing tables and adds missing columns (with the model default) so an existing database keeps working
after a release that adds fields. Column drops and type changes are left to a proper migration.
"""
import logging

from sqlalchemy import inspect, text
from sqlalchemy.engine import Engine

from . import models  # noqa: F401  (registers every table on Base.metadata)
from .database import Base

log = logging.getLogger("brms.migrate")


def _sql_default(col) -> str:
    d = col.default
    if d is None or not getattr(d, "is_scalar", False):
        return ""
    v = d.arg
    if isinstance(v, bool):
        return f" DEFAULT {1 if v else 0}"
    if isinstance(v, (int, float)):
        return f" DEFAULT {v}"
    if isinstance(v, str):
        return " DEFAULT '" + v.replace("'", "''") + "'"
    return ""


def ensure_schema(engine: Engine) -> list[str]:
    Base.metadata.create_all(bind=engine)
    insp = inspect(engine)
    applied: list[str] = []
    with engine.begin() as conn:
        for table in Base.metadata.sorted_tables:
            existing = {c["name"] for c in insp.get_columns(table.name)}
            for col in table.columns:
                if col.name in existing:
                    continue
                ctype = col.type.compile(dialect=engine.dialect)
                stmt = f'ALTER TABLE {table.name} ADD COLUMN {col.name} {ctype}{_sql_default(col)}'
                if not col.nullable and not _sql_default(col) and not col.primary_key:
                    # NOT NULL without a default cannot be added to a populated table; add it nullable instead
                    pass
                conn.execute(text(stmt))
                applied.append(f"{table.name}.{col.name}")
    if applied:
        log.info("Schema updated: added %s", ", ".join(applied))
    return applied
