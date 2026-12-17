"""Access-only identity and session queries owned by the caller's transaction."""
from collections.abc import Sequence
from datetime import datetime

from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from app.models import VisitorAccount, VisitorSession


def lock_by_login(db: Session, login: str) -> VisitorAccount | None:
    """Serialize attempt accounting and credential changes on the visitor row."""
    query = select(VisitorAccount).where(VisitorAccount.login == login).with_for_update()
    return db.scalar(query.execution_options(populate_existing=True))


def lock_by_id(db: Session, ident: int) -> VisitorAccount | None:
    """Refresh and lock the visitor before changing access or revoking sessions."""
    query = select(VisitorAccount).where(VisitorAccount.id == ident).with_for_update()
    return db.scalar(query.execution_options(populate_existing=True))


def account_page(db: Session, page: int, page_size: int) -> tuple[Sequence[VisitorAccount], int]:
    """Fetch a stable page with newly provisioned accounts first, ready to enable."""
    total = db.scalar(select(func.count()).select_from(VisitorAccount))
    query = select(VisitorAccount).order_by(VisitorAccount.id.desc()).offset((page - 1) * page_size).limit(page_size)
    return db.scalars(query).all(), total


def revoke_sessions(db: Session, ident: int) -> None:
    """Revoke every client session while the caller holds the visitor lock."""
    db.execute(delete(VisitorSession).where(VisitorSession.visitor_account_id == ident))


def active_session(db: Session, digest: str, now: datetime) -> tuple[VisitorAccount, VisitorSession] | None:
    """Read current enablement and expiry in the same query as the token lookup."""
    query = select(VisitorAccount, VisitorSession).join(VisitorSession).where(
        VisitorAccount.enabled.is_(True), VisitorSession.token_hash == digest, VisitorSession.expires_at > now,
    )
    row = db.execute(query).one_or_none()
    return None if row is None else (row[0], row[1])


def discard_stale_sessions(db: Session, ident: int, now: datetime, previous_digest: str | None) -> None:
    """Clean expired sessions and rotate a token belonging to the locked visitor only."""
    old = VisitorSession.expires_at <= now
    if previous_digest is not None:
        old = old | (VisitorSession.token_hash == previous_digest)
    # Under the visitor row lock, find existing keys first. An empty range DELETE
    # would otherwise lock an index gap shared by concurrent sign-ins for other accounts.
    query = select(VisitorSession.token_hash).where(VisitorSession.visitor_account_id == ident, old)
    for digest in db.scalars(query).all():
        delete_session(db, digest)


def add_session(db: Session, ident: int, digest: str, expiry: datetime) -> None:
    """Persist a new session in the caller's authentication transaction."""
    db.add(VisitorSession(visitor_account_id=ident, token_hash=digest, expires_at=expiry))


def delete_session(db: Session, digest: str) -> None:
    """Delete one session idempotently if a concurrent reset has already revoked it."""
    db.execute(delete(VisitorSession).where(VisitorSession.token_hash == digest))
