"""Serve a visitor's authorized image only while a current publication exposes it."""
from pathlib import Path
from stat import S_ISREG
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.responses import FileResponse

from app.controllers.dependencies import Db
from app.controllers.public.access import require_visitor
from app.controllers.public.query import only_query
from app.core.errors import AppError
from app.schemas.common import ItemId
from app.services.media import media_not_found, resolve_asset_file
from app.services.public_media import public_asset
from app.services.thumbnails import existing_cover_thumbnail, existing_display_thumbnail

router = APIRouter(prefix="/api/public", dependencies=[Depends(require_visitor)])


def _image(path: Path, mime: str) -> FileResponse:
    try:
        metadata = path.stat()
    except (FileNotFoundError, NotADirectoryError):
        raise media_not_found() from None
    if not S_ISREG(metadata.st_mode):
        raise media_not_found()
    return FileResponse(path, media_type=mime, stat_result=metadata,
                        headers={"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"})


def _public_image(id: int, db: Db, *, thumbnail: Literal["preferred", "required", "display"] | None = None) -> Response:
    """Check visibility and serve the selected bytes without reviving a cached response."""
    try:
        asset = public_asset(db, id)
        source = resolve_asset_file(asset)
        variant = None
        if thumbnail == "display":
            variant = existing_display_thumbnail(source)
        elif thumbnail:
            variant = existing_cover_thumbnail(source)
        if thumbnail == "required" and variant is None:
            raise media_not_found()
        return _image(variant, "image/webp") if variant else _image(source, asset.mime)
    except AppError as error:
        if error.status_code != 404:
            raise
        raise HTTPException(404, detail=error.detail, headers={"Cache-Control": "private, no-store"}) from error


@router.get("/media/{id}")
def public_media(id: ItemId, request: Request, db: Db) -> Response:
    """Serve a visitor-authorized original with a current published reference."""
    only_query(request)
    return _public_image(id, db)


@router.get("/media/{id}/thumbnail")
def public_thumbnail(id: ItemId, request: Request, db: Db) -> Response:
    """Serve the preferred card variant of an authorized and currently visible asset."""
    only_query(request)
    return _public_image(id, db, thumbnail="preferred")


@router.get("/media/{id}/catalog-thumbnail")
def public_catalog_thumbnail(id: ItemId, request: Request, db: Db) -> Response:
    """Serve a generated card image without putting a full detail cover in the list."""
    only_query(request)
    return _public_image(id, db, thumbnail="required")


@router.get("/media/{id}/display-thumbnail")
def public_display_thumbnail(id: ItemId, request: Request, db: Db) -> Response:
    """Serve a resized image for banners and case cards after checking access and visibility."""
    only_query(request)
    return _public_image(id, db, thumbnail="display")
