"""Anonymous readers see only released representations; admin permissions are separate."""
from types import SimpleNamespace

from fastapi.testclient import TestClient

from app.application import create_app
from app.core.db import session


def test_catalog_requests_do_not_require_a_visitor_session(monkeypatch):
    from app.services import public_catalog

    app = create_app()
    app.dependency_overrides[session] = lambda: None
    for name in ("page_content", "catalog_tree", "list_products", "product_detail", "list_cases", "case_detail"):
        monkeypatch.setattr(public_catalog, name, lambda *_: {"published": True})
    paths = [f"/api/public/pages/{page}" for page in ("home", "catalog", "cases", "contact")]
    paths.extend(f"/api/public/{path}" for path in ("catalog", "products", "products/1", "cases", "cases/1"))
    with TestClient(app, base_url="https://showcase.test") as client:
        for path in paths:
            response = client.get(path)
            assert response.status_code == 200, path
            assert response.json() == {"published": True}
            assert response.headers["Cache-Control"] == "private, no-store"
        assert client.get("/api/admin/visitor-accounts").status_code == 401
        assert client.get("/api/admin/items/7/preview?revision=1").status_code == 401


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
