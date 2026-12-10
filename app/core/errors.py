"""Business failures keep the stable API error contract without importing an HTTP framework."""


class AppError(Exception):
    """A user-facing rejection exposing only its declared detail.

    ``retry_after`` is the delay in seconds for the optional Retry-After header.
    """

    def __init__(self, status_code: int, code: str, message: str, issues: list[dict] | None = None,
                 *, retry_after: int | None = None):
        super().__init__(message)
        self.status_code = status_code
        self.retry_after = retry_after
        self.detail = {"code": code, "message": message, "issues": issues if issues is not None else []}
