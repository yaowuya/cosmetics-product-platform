"""Visitor login, logout, and read authorization shared by the H5 and native APIs."""
from collections import OrderedDict
from collections.abc import Iterator
import re
import secrets
from threading import Lock
from time import monotonic
from typing import Annotated

from fastapi import APIRouter, Depends, Request, Response

from app.controllers.dependencies import Db, check_csrf, csrf_for
from app.core.errors import AppError
from app.models import VisitorAccount
from app.schemas.visitors import VisitorSignIn
from app.services import visitor_auth

_PREFIX = "/api/public/access"
_SESSION_COOKIE = "showcase_visitor_session"
_CHALLENGE_COOKIE = "showcase_visitor_challenge"
_SESSION_PATH = "/api/public/"
_CHALLENGE_PATH = _PREFIX + "/login"
_SESSION_FLAGS = {"secure": True, "httponly": True, "samesite": "lax"}
_CHALLENGE_FLAGS = {**_SESSION_FLAGS, "samesite": "strict"}
_TOKEN = re.compile(r"[A-Za-z0-9_-]{43}")
_CHALLENGE_SECONDS = 600
_CHALLENGE_LIMIT = 4096
router = APIRouter(prefix=_PREFIX)


class LoginChallenges:
    """Bind one-use challenges to this instance's single ASGI worker."""

    def __init__(self) -> None:
        self._pending: OrderedDict[str, float] = OrderedDict()
        self._lock = Lock()

    def issue(self) -> str:
        """Give the browser a short-lived challenge without opening a database session."""
        nonce = secrets.token_urlsafe(32)
        with self._lock:
            now = monotonic()
            while self._pending and (next(iter(self._pending.values())) <= now or len(self._pending) >= _CHALLENGE_LIMIT):
                self._pending.popitem(last=False)
            self._pending[nonce] = now + _CHALLENGE_SECONDS
        return nonce

    def consume(self, nonce: str) -> bool:
        """Atomically spend a verified nonce before any visitor credential check."""
        with self._lock:
            return self._pending.pop(nonce, 0) > monotonic()


def _https(request: Request) -> None:
    if request.url.scheme != "https":
        raise AppError(403, "https_required", "访问登录必须使用 HTTPS")


def _credential(request: Request) -> tuple[str | None, bool]:
    # Native and browser credentials cannot compete or fall back to an admin login.
    cookie = request.cookies.get(_SESSION_COOKIE)
    headers = request.headers.getlist("authorization")
    if not headers:
        return cookie, cookie is not None
    if cookie is not None or len(headers) != 1:
        raise AppError(401, "ambiguous_visitor_session", "请重新登录")
    scheme, _, value = headers[0].partition(" ")
    if scheme.lower() != "bearer" or not _TOKEN.fullmatch(value):
        raise AppError(401, "invalid_visitor_session", "访问会话无效")
    return value, False


def require_visitor(request: Request, db: Db) -> VisitorAccount:
    """Check the current visitor session before a published route resolves content or files."""
    token, _ = _credential(request)
    if token:
        _https(request)
    return visitor_auth.current_session(db, token)[0]


def clear_spent_challenge(request: Request, response: Response) -> None:
    """Expire the browser cookie whenever this request has spent its H5 challenge."""
    if getattr(request.state, "visitor_challenge_used", False):
        response.delete_cookie(_CHALLENGE_COOKIE, path=_CHALLENGE_PATH, **_CHALLENGE_FLAGS)


@router.get("/login")
def login_challenge(request: Request, response: Response) -> dict[str, str]:
    """Bind a short-lived H5 anti-forgery challenge to this browser over HTTPS."""
    _https(request)
    nonce = request.app.state.visitor_login_challenges.issue()
    response.set_cookie(_CHALLENGE_COOKIE, nonce, max_age=_CHALLENGE_SECONDS, path=_CHALLENGE_PATH, **_CHALLENGE_FLAGS)
    return {"csrf_token": nonce}


def _admit_login(data: VisitorSignIn, request: Request) -> Iterator[tuple[VisitorSignIn, str | None]]:
    """Validate the transport and claim a slot that lasts through session cleanup."""
    _https(request)
    previous, cookie = _credential(request)
    h5 = data.client == "h5"
    if previous is not None and h5 != cookie:
        raise AppError(401, "invalid_visitor_transport", "访问会话与登录方式不符")
    if h5:
        nonce = request.cookies.get(_CHALLENGE_COOKIE)
        check_csrf(request, nonce)
        if nonce is None or not request.app.state.visitor_login_challenges.consume(nonce):
            raise AppError(403, "invalid_csrf", "登录校验已失效，请重试")
        request.state.visitor_challenge_used = True
    slots = request.app.state.visitor_login_slots
    if not slots.acquire(blocking=False):
        raise AppError(503, "visitor_login_busy", "登录繁忙，请稍后重试", retry_after=1)
    try:
        yield data, previous
    finally:
        slots.release()


@router.post("/login")
def login(attempt: Annotated[tuple[VisitorSignIn, str | None], Depends(_admit_login)],
          response: Response, db: Db) -> dict:
    """Issue a browser cookie or native bearer for a committed visitor session."""
    # Resolve admission before Db so the session closes before the slot is released.
    data, previous = attempt
    result, token = visitor_auth.sign_in(db, data.login, data.password, previous)
    if data.client == "h5":
        response.set_cookie(_SESSION_COOKIE, token, max_age=visitor_auth.SESSION_SECONDS,
                            path=_SESSION_PATH, **_SESSION_FLAGS)
    else:
        result["access_token"] = token
    return result


@router.get("/me")
def me(request: Request, db: Db) -> dict:
    """Return the current visitor state and browser logout token without renewing access."""
    token, browser = _credential(request)
    if token:
        _https(request)
    visitor, stored = visitor_auth.current_session(db, token)
    result = visitor_auth.session_profile(visitor, stored.expires_at)
    if browser:
        result["csrf_token"] = csrf_for(token)
    return result


@router.post("/logout", status_code=204, response_class=Response)
def logout(request: Request, db: Db) -> Response:
    """Revoke this visitor session and clear its cookie on the browser transport."""
    token, browser = _credential(request)
    if token:
        _https(request)
    _, stored = visitor_auth.current_session(db, token)
    if browser:
        check_csrf(request, csrf_for(token))
    visitor_auth.sign_out(db, stored)
    response = Response(status_code=204)
    if browser:
        response.delete_cookie(_SESSION_COOKIE, path=_SESSION_PATH, **_SESSION_FLAGS)
    return response
