"""Serve an image only while a current publication exposes it."""
import re
from hashlib import blake2s
from pathlib import Path
from stat import S_ISREG
from typing import Literal

from fastapi import APIRouter, HTTPException, Request, Response
from fastapi.responses import FileResponse

from app.controllers.dependencies import Db
from app.controllers.public.query import only_query
from app.core.errors import AppError
from app.schemas.common import ItemId
from app.services.media import media_not_found, resolve_asset_file
from app.services.public_media import public_asset
from app.services.thumbnails import existing_cover_thumbnail, existing_display_thumbnail

router = APIRouter(prefix="/api/public")
IMAGE_CACHE_CONTROL = "private, no-cache"
# 一个带引号的标签内部允许逗号，不能按逗号直接切分验证器。
_ETAG = re.compile(r'(?:^|,)[ \t]*((?:W/)?"[\x21\x23-\x7e\x80-\xff]*")[ \t]*(?=,|$)')


def _image(request: Request, path: Path, mime: str) -> Response:
    try:
        metadata = path.stat()
    except (FileNotFoundError, NotADirectoryError):
        raise media_not_found() from None
    if not S_ISREG(metadata.st_mode):
        raise media_not_found()
    # 素材与变体不可原地修改；区分原图和变体且避免重验时通读大文件。
    identity = f"{path.name}:{metadata.st_ino}:{metadata.st_size}:{metadata.st_mtime_ns}:{metadata.st_ctime_ns}"
    etag = '"' + blake2s(identity.encode(), digest_size=16).hexdigest() + '"'
    headers = {"ETag": etag, "Cache-Control": IMAGE_CACHE_CONTROL, "X-Content-Type-Options": "nosniff"}
    validators = ",".join(request.headers.getlist("if-none-match"))
    if validators.strip() == "*" or any(tag.removeprefix("W/") == etag for tag in _ETAG.findall(validators)):
        return Response(status_code=304, headers=headers)
    return FileResponse(path, media_type=mime, stat_result=metadata, headers=headers)


def _public_image(request: Request, id: int, db: Db, *, thumbnail: Literal["preferred", "required", "display"] | None = None) -> Response:
    """Revalidate bytes only after confirming a live public reference and an existing file."""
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
        return _image(request, variant, "image/webp") if variant else _image(request, source, asset.mime)
    except AppError as error:
        if error.status_code != 404:
            raise
        raise HTTPException(404, detail=error.detail, headers={"Cache-Control": "private, no-store"}) from error


@router.get("/media/{id}")
def public_media(id: ItemId, request: Request, db: Db) -> Response:
    """Serve the original bytes of an image with a current published reference."""
    only_query(request)
    return _public_image(request, id, db)


@router.get("/media/{id}/thumbnail")
def public_thumbnail(id: ItemId, request: Request, db: Db) -> Response:
    """Serve the preferred card variant of an authorized and currently visible asset."""
    only_query(request)
    return _public_image(request, id, db, thumbnail="preferred")


@router.get("/media/{id}/catalog-thumbnail")
def public_catalog_thumbnail(id: ItemId, request: Request, db: Db) -> Response:
    """Serve a generated card image without putting a full detail cover in the list."""
    only_query(request)
    return _public_image(request, id, db, thumbnail="required")


@router.get("/media/{id}/display-thumbnail")
def public_display_thumbnail(id: ItemId, request: Request, db: Db) -> Response:
    """Serve a resized image for banners and case cards after checking access and visibility."""
    only_query(request)
    return _public_image(request, id, db, thumbnail="display")
