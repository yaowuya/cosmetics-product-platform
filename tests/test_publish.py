"""Verify one real publication transaction and an idempotent lost-receipt retry."""
from fastapi.testclient import TestClient
from PIL import Image
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.models import Account, Asset, ContentItem, DirectoryNode, Draft, DraftPlace, Release
from app.schemas.releases import PublishDraft
from app.services import checks
from app.services.publish import publish_one


def test_publish_receipt(mysql_engine, monkeypatch):
    """A duplicate confirmation returns the same receipt; failed writes roll back together."""
    monkeypatch.setenv("DATABASE_URL", mysql_engine.url.render_as_string(hide_password=False))
    from app.core.security import hash_password
    from main import app

    with mysql_engine.begin() as db:
        actor = db.execute(text("INSERT INTO account(login,password_hash,can_edit,can_publish,must_change_password) VALUES ('publish-acceptance',:p,1,1,0)"),
                           {"p": hash_password("publish-test-password")}).lastrowid
    item = None
    revision = None
    try:
        with TestClient(app, base_url="https://showcase.test", client=("192.0.2.90", 50000), raise_server_exceptions=False) as client:
            origin = {"Origin": "https://showcase.test"}
            nonce = client.get("/api/admin/login").json()["csrf_token"]
            login = client.post("/api/admin/login", headers={**origin, "X-CSRF-Token": nonce},
                                json={"login": "publish-acceptance", "password": "publish-test-password"})
            headers = {**origin, "X-CSRF-Token": login.json()["csrf_token"]}
            initial = client.get("/api/admin/config/business_contact").json()
            item = initial["id"]; revision = initial["revision"]
            endpoint = f"/api/admin/items/{item}"
            first_draft = client.put(endpoint + "/draft", headers=headers, json={"expected_revision": revision,
                                      "body": {"title": "商务联系", "email": "contact@example.invalid"}}).json()
            params = {"expected_revision": first_draft["revision"], "request_key": "test-confirmation-original"}
            first = client.post(endpoint + "/publish", headers=headers, json=params)
            assert first.status_code == 200
            replay = client.post(endpoint + "/publish", headers=headers, json=params)
            assert replay.json() == first.json()
            assert client.post(endpoint + "/publish", headers=headers, json={**params, "request_key": "different-key"}).status_code == 409
            assert client.post(endpoint + "/publish", headers=headers, json={**params, "expected_revision": "0"}).status_code == 409
            query = {"target_kind": "config", "target_id": item, "request_key": params["request_key"]}
            ledger = client.get("/api/admin/audit", params=query)
            assert ledger.status_code == 200 and ledger.json()["total"] == 1
            assert ledger.json()["items"][0]["details"]["receipt"] == first.json()
            after = client.get(endpoint).json()
            second = client.put(endpoint + "/draft", headers=headers, json={"expected_revision": after["revision"], "body": {"title": "尚未上线"}}).json()
            from app.repositories import releases
            def fail_audit(*args, **kwargs):
                """Abort in the transaction after appending a release, before commit."""
                raise RuntimeError("test transaction abort")
            with monkeypatch.context() as fault:
                fault.setattr(releases, "add_publish_audit", fail_audit)
                denied = client.post(endpoint + "/publish", headers=headers,
                                     json={"expected_revision": second["revision"], "request_key": "rollback-probe"})
                assert denied.status_code == 500
            untouched = client.get(endpoint).json()
            assert untouched["live_id"] == first.json()["release_id"] and untouched["draft"] == second["draft"]
            with mysql_engine.connect() as db:
                assert db.scalar(text("SELECT COUNT(*) FROM `release` WHERE item_id=:i"), {"i": item}) == 1
                assert db.scalar(text("SELECT COUNT(*) FROM audit WHERE actor_id=:a AND action='publish'"), {"a": actor}) == 1
            with mysql_engine.begin() as db:
                db.execute(text("UPDATE account SET can_publish=0 WHERE id=:a"), {"a": actor})
            assert client.post(endpoint + "/publish", headers=headers, json=params).status_code == 403
    finally:
        with mysql_engine.begin() as db:
            if item is not None:
                db.execute(text("UPDATE content_item SET live_id=NULL,revision=:rev WHERE id=:i"), {"rev": revision, "i": item})
                db.execute(text("DELETE FROM draft WHERE item_id=:i"), {"i": item})
                db.execute(text("DELETE FROM `release` WHERE item_id=:i"), {"i": item})
            db.execute(text("DELETE FROM audit WHERE actor_id=:a"), {"a": actor})
            db.execute(text("DELETE FROM `session` WHERE account_id=:a"), {"a": actor})
            db.execute(text("DELETE FROM account WHERE id=:a"), {"a": actor})


def test_product_publish_prunes_unregistered_inactive_cover_in_either_template(mysql_engine, monkeypatch, tmp_path):
    """Both template switches must respect the release FK and retain registered inactive covers."""
    monkeypatch.setenv("ASSET_ROOT", str(tmp_path))
    Image.new("RGB", (16, 16)).save(tmp_path / "square.png")
    Image.new("RGB", (24, 16)).save(tmp_path / "active-cover.png")
    with Session(mysql_engine, expire_on_commit=False) as db, db.begin():
        actor = Account(login="specialized-publisher", password_hash="fixture", can_edit=True,
                        can_publish=True, must_change_password=False)
        place = DirectoryNode()
        db.add_all((actor, place))
        db.flush()
        square = Asset(storage_key="square.png", bytes=1, mime="image/png", created_by=actor.id)
        wide = Asset(storage_key="active-cover.png", bytes=1, mime="image/png", created_by=actor.id)
        retained = Asset(storage_key="old-cover.png", bytes=1, mime="image/png", created_by=actor.id)
        db.add_all((square, wide, retained))
        db.flush()
        products = []
        for template, active, inactive in (("medical", "detail_cover_asset_id", "cover_asset_id"),
                                           ("standard", "cover_asset_id", "detail_cover_asset_id")):
            for cover in ("9223372036854775807", str(retained.id)):
                item = ContentItem(kind="product", revision=1)
                db.add(item)
                db.flush()
                body = {"product_template": template, "name": "示例", "benefit": "功效", "structure": "结构",
                        "applicable_scope": "范围", "registration_no": "MED-1", "dosage_form": "敷料",
                        "short_benefit": "功效", "ingredients": "成分", "highlights": "亮点", "formula_no": "F-1",
                        "production_status": "待确认", "thumbnail_asset_id": str(square.id),
                        "detail_asset_ids": [str(square.id)], active: str(wide.id), inactive: cover}
                db.add(Draft(item_id=item.id, body=body, edited_by=actor.id))
                db.flush()
                db.add(DraftPlace(item_id=item.id, node_id=place.id))
                products.append((item.id, active, inactive, str(retained.id) if cover == str(retained.id) else None))

    monkeypatch.setattr(checks, "active_directory", lambda _db: {str(place.id): {}})
    try:
        for index, (item_id, active, inactive, cover) in enumerate(products):
            with Session(mysql_engine) as db:
                receipt = publish_one(db, actor.id, item_id,
                                      PublishDraft(expected_revision="1", request_key=f"specialized-private-cover-{index}"))
                release = db.get(Release, int(receipt["release_id"]))
                assert release.body[active] == str(wide.id) and release.body.get(inactive) == cover
                ids = set(db.scalars(text("SELECT asset_id FROM release_asset WHERE release_id=:id"), {"id": release.id}))
                assert ids == ({square.id, wide.id, retained.id} if cover else {square.id, wide.id})
    finally:
        with mysql_engine.begin() as db:
            for item_id, *_ in products:
                db.execute(text("UPDATE content_item SET live_id=NULL WHERE id=:id"), {"id": item_id})
                for table in ("release_place", "release_asset"):
                    db.execute(text(f"DELETE FROM {table} WHERE release_id IN (SELECT id FROM `release` WHERE item_id=:id)"),
                               {"id": item_id})
                db.execute(text("DELETE FROM `release` WHERE item_id=:id"), {"id": item_id})
                db.execute(text("DELETE FROM content_item WHERE id=:id"), {"id": item_id})
            db.execute(text("DELETE FROM audit WHERE actor_id=:id"), {"id": actor.id})
            db.execute(text("DELETE FROM asset WHERE created_by=:id"), {"id": actor.id})
            db.execute(text("DELETE FROM directory_node WHERE id=:id"), {"id": place.id})
            db.execute(text("DELETE FROM account WHERE id=:id"), {"id": actor.id})
