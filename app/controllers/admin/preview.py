"""Editor-only access to the saved draft or the published snapshot selected for preview."""
from typing import Annotated

from fastapi import APIRouter, Query

from app.controllers.dependencies import Db, Editor
from app.core.errors import AppError
from app.schemas.common import ItemId
from app.services.preview import published_preview, saved_preview

router = APIRouter(prefix="/api/admin")


@router.get("/items/{id}/preview")
def preview(id: ItemId, db: Db, _actor: Editor, revision: str | None = None,
            seq: Annotated[int | None, Query(ge=1, le=2**31 - 1)] = None) -> dict:
    """Require one exact selection; do not share or depend on a visitor session."""
    if seq is not None and revision is None:
        return published_preview(db, id, seq)
    if revision is not None and seq is None:
        return saved_preview(db, id, revision)
    raise AppError(422, "preview_selection", "请选择一个草稿修订或线上版本")
