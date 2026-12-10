"""Provision and revoke catalog access within the existing governance transaction."""
import secrets

from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.errors import AppError
from app.core.security import hash_password, password_matches
from app.models import Account, Audit, VisitorAccount
from app.repositories import accounts, visitors
from app.schemas.visitors import NewVisitorAccount, PasswordChoice
from app.services.auth import authorize


def _view(visitor: VisitorAccount) -> dict:
    return {"id": str(visitor.id), "login": visitor.login, "enabled": visitor.enabled}


def _password(data: PasswordChoice) -> str:
    return data.password if data.password is not None else f"{secrets.randbelow(1_000_000):06d}"


def _lock_actor(db: Session, actor: Account) -> int:
    # The route's capability check precedes the write lock. Recheck after acquiring it.
    ident = actor.id
    authorize(accounts.lock_accounts(db, ident).get(ident), "manage")
    return ident


def _lock_target(db: Session, ident: int) -> VisitorAccount:
    visitor = visitors.lock_by_id(db, ident)
    if visitor is None:
        raise AppError(404, "visitor_not_found", "访问账号不存在")
    return visitor


def _audit(db: Session, actor_id: int, action: str, visitor: VisitorAccount) -> None:
    db.add(Audit(actor_id=actor_id, action=action, target_kind="visitor_account", target_id=visitor.id,
                 details={"login": visitor.login, "enabled": visitor.enabled}))


def list_accounts(db: Session, page: int, page_size: int) -> dict:
    """List access accounts for an authorized manager without credential fields."""
    rows, total = visitors.account_page(db, page, page_size)
    return {"items": [_view(row) for row in rows], "total": total, "page": page, "page_size": page_size}


def open_account(db: Session, actor: Account, data: NewVisitorAccount) -> dict:
    """Commit a disabled visitor and audit entry before handing over its initial PIN."""
    pin = _password(data)
    visitor = VisitorAccount(login=data.login, password_hash=hash_password(pin), enabled=False)
    actor_id = _lock_actor(db, actor)
    try:
        db.add(visitor)
        db.flush()
        _audit(db, actor_id, "visitor_created", visitor)
        view = _view(visitor)
        db.commit()
    except IntegrityError as error:
        db.rollback()
        if error.orig.args[0] != 1062:
            raise
        raise AppError(409, "visitor_login_conflict", "该访问账号已存在") from None
    return {**view, "password": pin}


def set_enabled(db: Session, actor: Account, ident: int, enabled: bool) -> dict:
    """Audit real state changes and revoke all sessions on disable in the same commit."""
    actor_id = _lock_actor(db, actor)
    visitor = _lock_target(db, ident)
    if visitor.enabled != enabled:
        visitor.enabled = enabled
        if not enabled:
            visitors.revoke_sessions(db, ident)
        _audit(db, actor_id, "visitor_enabled" if enabled else "visitor_disabled", visitor)
    view = _view(visitor)
    db.commit()
    return view


def reset_password(db: Session, actor: Account, ident: int, data: PasswordChoice) -> dict:
    """Replace the PIN and revoke both clients without changing enablement or shortening a pause."""
    actor_id = _lock_actor(db, actor)
    visitor = _lock_target(db, ident)
    pin = _password(data)
    while password_matches(pin, visitor.password_hash):
        # A reset must make the old PIN unusable, including an accidental generated collision.
        if data.password is not None:
            raise AppError(422, "visitor_password_unchanged", "请填写与当前密码不同的六位数字")
        pin = _password(data)
    visitor.password_hash = hash_password(pin)
    visitors.revoke_sessions(db, ident)
    _audit(db, actor_id, "visitor_password_reset", visitor)
    view = _view(visitor)
    db.commit()
    return {**view, "password": pin}
