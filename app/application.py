"""Assemble the API independently of listeners, credentials, migrations and frontend builds."""
from threading import BoundedSemaphore

from fastapi import FastAPI, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, PlainTextResponse
from starlette.exceptions import HTTPException

from app.controllers import system
from app.controllers.admin import accounts, append, auth, checks, config, history, items, lifecycle, media, preview, publish, visitors
from app.controllers.public import access, catalog, media as public_media
from app.core.errors import AppError


def _protect_response(request: Request, response: Response) -> Response:
    access.clear_spent_challenge(request, response)
    path = request.url.path
    public_image = (path.startswith("/api/public/media/") and response.status_code in (200, 206, 304)
                    and response.headers.get("Cache-Control") == public_media.IMAGE_CACHE_CONTROL)
    if path.startswith(("/api/admin/", "/api/public/")) and not public_image:
        response.headers["Cache-Control"] = "private, no-store"
    return response


def create_app() -> FastAPI:
    """Build a fresh API for ASGI hosting, PyCharm or in-process tests. Never open the database here."""
    api = FastAPI(title="产品展示", docs_url=None, redoc_url=None, openapi_url=None)
    api.state.visitor_login_challenges = access.LoginChallenges()
    # Keep concurrent visitor sign-ins below the default five-connection pool size.
    api.state.visitor_login_slots = BoundedSemaphore(4)
    for module in (auth, accounts, visitors, items, config, media, preview, append, checks, publish, lifecycle, history,
                   access, catalog, public_media, system):
        api.include_router(module.router)

    @api.exception_handler(AppError)
    async def business_error(_request: Request, error: AppError) -> JSONResponse:
        headers = {"Retry-After": str(error.retry_after)} if error.retry_after is not None else None
        return JSONResponse(error.detail, status_code=error.status_code, headers=headers)

    @api.exception_handler(HTTPException)
    async def http_error(_request: Request, error: HTTPException) -> JSONResponse:
        body = error.detail if isinstance(error.detail, dict) else {
            "code": "http_error", "message": error.detail, "issues": [],
        }
        return JSONResponse(body, status_code=error.status_code, headers=error.headers)

    @api.exception_handler(RequestValidationError)
    async def bad_input(_request: Request, error: RequestValidationError) -> JSONResponse:
        # The framework's raw validation details can include submitted passwords.
        # Unknown property names can themselves include submitted secrets.
        issues = [{"field": "body" if issue["type"] == "extra_forbidden" else ".".join(map(str, issue["loc"][1:])),
                   "reason": "输入格式无效"} for issue in error.errors()]
        return JSONResponse({"code": "invalid_input", "message": "请求参数无效", "issues": issues}, status_code=422)

    @api.exception_handler(Exception)
    async def unexpected_error(request: Request, _error: Exception) -> Response:
        # Starlette generates these errors outside user middleware.
        return _protect_response(request, PlainTextResponse("Internal Server Error", status_code=500))

    @api.middleware("http")
    async def no_private_cache(request: Request, call_next) -> Response:
        return _protect_response(request, await call_next(request))

    return api
