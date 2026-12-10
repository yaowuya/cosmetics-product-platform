"""Authenticate visitors and serialize shared attempt tracking with access revocation."""
from datetime import UTC, datetime, timedelta
from math import ceil
import secrets

from sqlalchemy.orm import Session

from app.core.errors import AppError
from app.core.security import DUMMY_PASSWORD_HASH, password_matches, token_digest
from app.models import VisitorAccount, VisitorSession
from app.repositories import visitors

SESSION_SECONDS = 48 * 60 * 60
_FAILURE_LIMIT = 5
_PAUSE = timedelta(minutes=15)


def _now() -> datetime:
    # The account and session timestamps are stored as naive UTC in MySQL.
    return datetime.now(UTC).replace(tzinfo=None)


def _invalid_login() -> AppError:
    return AppError(401, "invalid_visitor_login", "访问账号或密码错误")


def _paused(until: datetime, now: datetime) -> AppError:
    return AppError(429, "visitor_login_paused", "登录已暂停，请稍后重试",
                    retry_after=ceil((until - now).total_seconds()))


def _login_error(visitor: VisitorAccount | None, password: str, now: datetime) -> AppError | None:
    """Evaluate one attempt and update the locked visitor's counter if applicable."""
    if visitor is None:
        password_matches(password, DUMMY_PASSWORD_HASH)
        return _invalid_login()
    if not visitor.enabled:
        if password_matches(password, visitor.password_hash):
            return AppError(403, "visitor_disabled", "访问账号已停用，请联系管理员")
        return _invalid_login()
    if visitor.locked_until is not None:
        if visitor.locked_until > now:
            return _paused(visitor.locked_until, now)
        visitor.failed_attempts, visitor.locked_until = 0, None
    if password_matches(password, visitor.password_hash):
        visitor.failed_attempts = 0
        return None
    visitor.failed_attempts += 1
    if visitor.failed_attempts == _FAILURE_LIMIT:
        visitor.locked_until = now + _PAUSE
        return _paused(visitor.locked_until, now)
    return _invalid_login()


def session_profile(visitor: VisitorAccount, expiry: datetime) -> dict[str, str]:
    """Copy the visitor ID, login and fixed UTC session expiry for the API."""
    return {"id": str(visitor.id), "login": visitor.login, "expires_at": expiry.isoformat() + "Z"}


def sign_in(db: Session, login: str, password: str, prior_token: str | None) -> tuple[dict[str, str], str]:
    """Commit the login attempt and return the public profile and token on success."""
    with db.begin():
        visitor = visitors.lock_by_login(db, login)
        error = _login_error(visitor, password, _now())
        if error is None and visitor is not None:
            now = _now()
            expiry = now + timedelta(seconds=SESSION_SECONDS)
            token = secrets.token_urlsafe(32)
            visitors.discard_stale_sessions(db, visitor.id, now, token_digest(prior_token) if prior_token else None)
            visitors.add_session(db, visitor.id, token_digest(token), expiry)
            # Copy the profile under the row lock before commit expires the ORM object.
            return session_profile(visitor, expiry), token
    # Raising inside the transaction would roll back an unsuccessful attempt's count.
    raise error or _invalid_login()


def current_session(db: Session, token: str | None) -> tuple[VisitorAccount, VisitorSession]:
    """Validate against current access without extending the original session expiry."""
    if not token:
        raise AppError(401, "visitor_session_required", "请登录查看产品目录")
    match = visitors.active_session(db, token_digest(token), _now())
    if match is None:
        raise AppError(401, "visitor_session_expired", "访问会话已失效，请重新登录")
    return match


def sign_out(db: Session, stored: VisitorSession) -> None:
    """End the current client session without revoking the visitor's other logins."""
    # Match sign-in and governance lock order so expiry cleanup cannot race this deletion.
    visitors.lock_by_id(db, stored.visitor_account_id)
    visitors.delete_session(db, stored.token_hash)
    db.commit()
