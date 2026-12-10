"""Build a preview from the specific saved draft or current release selected by an editor."""
from sqlalchemy.orm import Session

from app.core.errors import AppError
from app.core.ids import parse_id
from app.repositories.history import get_version
from app.repositories.items import get_item, release_place_ids
from app.repositories.media import registered_ids
from app.schemas.content import effective_product_body
from app.schemas.products import present_product
from app.services.directory import active_directory
from app.services.items import item_view
from app.services.media import asset_ids


def saved_preview(db: Session, item_id: int, revision: str) -> dict:
    """Reject stale revisions and bind each registered image URL to this same draft."""
    expected = parse_id(revision, "revision", zero=True)
    item = get_item(db, item_id)
    if item is None:
        raise AppError(404, "draft_not_found", "草稿不存在")
    if item.revision != expected:
        raise AppError(409, "preview_conflict", "草稿已变化，请重新核对")
    view = item_view(db, item)
    body = view["draft"]
    if body is None:
        raise AppError(404, "draft_not_found", "草稿不存在")
    if item.kind == "product":
        body = present_product(effective_product_body(body), view["place_ids"], active_directory(db))
    ids = {int(ident) for ident in asset_ids(body)}
    return {"id": str(item_id), "kind": item.kind, "config_slot": item.config_slot,
            "revision": revision, "body": body, "place_ids": view["place_ids"],
            "media_urls": {str(ident): f"/api/admin/media/{ident}?item_id={item_id}&revision={revision}"
                           for ident in registered_ids(db, ids)}}


def published_preview(db: Session, item_id: int, seq: int) -> dict:
    """Return only the selected current release, with its private version-bound images."""
    item = get_item(db, item_id)
    if item is None:
        raise AppError(404, "item_not_found", "内容不存在")
    version = get_version(db, item_id, seq)
    if version is None or version.id != item.live_id:
        raise AppError(409, "preview_conflict", "线上版本已变化，请刷新后台页面")
    places = [str(ident) for ident in release_place_ids(db, version.id)]
    body = version.body
    if item.kind == "product":
        body = present_product(effective_product_body(body), places, active_directory(db))
    ids = {int(ident) for ident in asset_ids(body)}
    return {"id": str(item_id), "kind": item.kind, "config_slot": item.config_slot,
            "revision": str(version.source_revision), "seq": seq, "body": body, "place_ids": places,
            "media_urls": {str(ident): f"/api/admin/media/{ident}?item_id={item_id}&seq={seq}"
                           for ident in registered_ids(db, ids)}}
