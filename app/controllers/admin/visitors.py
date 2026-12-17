"""Manager-only endpoints for H5 and mini program access accounts."""
from fastapi import APIRouter

from app.controllers.admin.accounts import Page, PageSize, ResourceId
from app.controllers.dependencies import Db, Manager
from app.schemas.visitors import NewVisitorAccount, PasswordChoice, VisitorAccountChange
from app.services import visitor_accounts as service

router = APIRouter(prefix="/api/admin/visitor-accounts")


@router.get("")
def list_accounts(db: Db, _actor: Manager, page: Page = 1, page_size: PageSize = 20) -> dict:
    """Read access accounts and current enabled states under governance authority."""
    return service.list_accounts(db, page, page_size)


@router.post("", status_code=201)
def open_account(data: NewVisitorAccount, db: Db, actor: Manager) -> dict:
    """Open a disabled account and return its PIN for delivery once."""
    return service.open_account(db, actor, data)


@router.patch("/{account_id}")
def set_enabled(account_id: ResourceId, data: VisitorAccountChange, db: Db, actor: Manager) -> dict:
    """Enable or disable access under the current manager's write authorization."""
    return service.set_enabled(db, actor, account_id, data.enabled)


@router.post("/{account_id}/reset-password")
def reset_password(account_id: ResourceId, data: PasswordChoice, db: Db, actor: Manager) -> dict:
    """Return the replacement PIN after the credential and session changes commit."""
    return service.reset_password(db, actor, account_id, data)
