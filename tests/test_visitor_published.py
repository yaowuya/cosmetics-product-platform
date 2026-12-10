"""The original catalog and media URLs require current visitor access before lookups."""
from types import SimpleNamespace

from fastapi.testclient import TestClient

from app.application import create_app
from app.core.db import session


def test_old_urls_reject_before_content_lookup():
    app = create_app()
    app.dependency_overrides[session] = lambda: None
    paths = [f"/api/public/pages/{page}" for page in ("home", "catalog", "cases", "contact")]
    paths.extend(f"/api/public/{path}" for path in ("catalog", "products", "products/1", "cases", "cases/1"))
    paths.extend(
        f"/api/public/media/1{variant}"
        for variant in ("", "/thumbnail", "/catalog-thumbnail", "/display-thumbnail")
    )
    with TestClient(app, base_url="https://showcase.test", raise_server_exceptions=False) as client:
        for path in paths:
            response = client.get(path, headers={"If-None-Match": "*"})
            assert response.status_code == 401, path
            assert response.headers["Cache-Control"] == "private, no-store"


def test_admin_detail_exposes_sequence_from_the_loaded_live_version(monkeypatch):
    from app.services import items as service

    live = SimpleNamespace(id=42, seq=3, body={"name": "Published"})
    monkeypatch.setattr(service.items, "get_draft", lambda *_: None)
    monkeypatch.setattr(service.items, "get_release", lambda _, ident: live if ident == live.id else None)
    monkeypatch.setattr(service.items, "release_place_ids", lambda *_: [])
    monkeypatch.setattr(service.items, "has_history", lambda *_: True)
    item = SimpleNamespace(id=7, kind="product", config_slot=None, revision=5, live_id=42, archived_at=None)
    result = service.item_view(None, item)
    assert result["live"] == live.body and result["live_seq"] == 3
    assert result["live_id"] == "42"
    item.live_id = None
    assert service.item_view(None, item)["live_seq"] is None
