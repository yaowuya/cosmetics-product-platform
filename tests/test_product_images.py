"""Product image roles and ordered galleries keep existing single-image products readable."""
import pytest
from PIL import Image

from app.core.errors import AppError
from app.models import Asset, ContentItem, Release
from app.schemas.content import missing_item_fields
from app.services import checks, items, preview, public_catalog, public_media
from app.services.items import normalize_body


def test_gallery_draft_is_ordered_bounded_and_displaces_legacy_field():
    """Keep explicit empty galleries, and reject invalid arrays without falling back."""
    body = {"cover_asset_id": "1", "thumbnail_asset_id": "2", "detail_asset_id": "9"}
    assert normalize_body("product", None, body) == body
    dual = {**body, "detail_asset_ids": ["5", "3", "4"]}
    assert normalize_body("product", None, dual) == {
        "cover_asset_id": "1", "thumbnail_asset_id": "2", "detail_asset_ids": ["5", "3", "4"],
    }
    assert normalize_body("product", None, {**dual, "detail_asset_ids": []})["detail_asset_ids"] == []
    for value in (None, "", [1]):
        with pytest.raises(AppError) as error:
            normalize_body("product", None, {**body, "detail_asset_ids": value})
        assert error.value.status_code == 422


def test_catalog_uses_only_generated_variant_of_legacy_cover_and_gallery_projects_in_order(monkeypatch):
    """Keep separate card images preferred and expose only a generated derivative of a cover."""
    body = {"name": "Square", "cover_asset_id": "1", "thumbnail_asset_id": "2",
            "detail_asset_id": "9", "detail_asset_ids": ["5", "3", "4"]}
    monkeypatch.setattr(public_catalog, "active_directory", lambda _db: {"1": {}})
    monkeypatch.setattr(public_catalog.releases, "products_in_nodes", lambda *_: {1: (body, {"1"})})

    def card():
        return public_catalog.list_products(None, None, None, None, 1, 20)["items"][0]["body"]

    def detail():
        return public_catalog.product_detail(None, 1)["body"]

    square = "/api/public/media/2"
    assert card() == {"name": "Square", "catalog_image_url": square, "thumbnail_asset_url": square,
                      "cover_asset_url": square, "cover_thumbnail_url": f"{square}/thumbnail"}
    assert detail() == {"name": "Square", "cover_asset_url": "/api/public/media/1",
                        "detail_asset_url": "/api/public/media/5",
                        "detail_asset_urls": [f"/api/public/media/{id}" for id in (5, 3, 4)]}
    body["thumbnail_asset_id"] = body["cover_asset_id"]
    legacy = {"name": "Square", "catalog_thumbnail_url": "/api/public/media/1/catalog-thumbnail"}
    assert card() == legacy
    del body["thumbnail_asset_id"]
    assert card() == legacy
    gallery = [str(ident) for ident in range(25, 5, -1)]
    body["detail_asset_ids"] = gallery
    assert detail()["detail_asset_urls"] == [f"/api/public/media/{ident}" for ident in gallery]
    assert detail()["detail_asset_url"] == "/api/public/media/25"
    body["detail_asset_ids"] = []
    assert detail()["detail_asset_urls"] == [] and "detail_asset_url" not in detail()
    del body["detail_asset_ids"]
    assert detail()["detail_asset_urls"] == [detail()["detail_asset_url"]] == ["/api/public/media/9"]
    del body["cover_asset_id"]
    assert card() == {"name": "Square"}


def test_publish_review_requires_explicit_nonempty_gallery(monkeypatch):
    """Review every chosen gallery asset and keep the independent catalog square in the release."""
    body = {field: "文本" for field in ("name", "short_benefit", "benefit", "ingredients", "highlights",
                                       "formula_no", "production_status")}
    body.update({"cover_asset_id": "1", "thumbnail_asset_id": "2", "detail_asset_id": "9", "detail_asset_ids": []})
    monkeypatch.setattr(checks, "item_view", lambda *_: {"draft": body, "revision": "1", "place_ids": ["1"]})
    monkeypatch.setattr(checks, "active_directory", lambda _db: {"1": {}})
    ids = set()

    def available_assets(_db, data):
        ids.clear()
        ids.update(data)
        return {str(id): id for id in data if id != 4}

    monkeypatch.setattr(checks.releases, "check_assets", available_assets)
    monkeypatch.setattr(checks, "_available", lambda asset: asset is not None)
    item = ContentItem(id=1, kind="product")
    _, report = checks.review_snapshot(None, item)
    assert [issue["field"] for issue in report["issues"]] == ["detail_asset_ids"]
    assert ids == {1, 2}

    body["detail_asset_ids"] = ["5", "4"]
    snapshot, report = checks.review_snapshot(None, item)
    assert [issue["field"] for issue in report["issues"]] == ["detail_asset_ids.1"]
    assert snapshot["thumbnail_asset_id"] == "2" and "detail_asset_id" not in snapshot
    assert ids == {1, 2, 4, 5}

    body["detail_asset_ids"] = ["3", "5"]
    _, report = checks.review_snapshot(None, item)
    assert report["eligible"] and ids == {1, 2, 3, 5}


@pytest.mark.parametrize("template", [None, "standard", "medical", "export"])
def test_product_galleries_accept_twenty_ordered_images_and_reject_twenty_one(template):
    """Use the same maximum for legacy payloads and each explicit template."""
    gallery = [str(ident) for ident in range(25, 5, -1)]
    body = {field: "文本" for field in ("name", "short_benefit", "benefit", "ingredients", "highlights", "formula_no",
                                       "structure", "applicable_scope", "registration_no", "dosage_form", "description")}
    body.update(cover_asset_id="1", thumbnail_asset_id="2", detail_cover_asset_id="3", production_status="待确认",
                detail_asset_ids=gallery)
    if template:
        body["product_template"] = template
    normalized = normalize_body("product", None, body)
    assert normalized["detail_asset_ids"] == gallery
    assert missing_item_fields("product", normalized, has_placement=True) == []

    overflow = {**body, "detail_asset_ids": gallery + ["26"]}
    with pytest.raises(AppError) as exc:
        normalize_body("product", None, overflow)
    assert exc.value.status_code == 422
    assert missing_item_fields("product", overflow, has_placement=True) == ["detail_asset_ids"]


def test_product_templates_keep_their_minimum_gallery_counts():
    """Require one medical image or three export images, without requiring an export cover."""
    gallery = ["6", "5", "4", "3", "2", "1"]
    medical = {"product_template": "medical", "name": "示例", "benefit": "功效", "structure": "结构",
               "applicable_scope": "范围", "registration_no": "MED-1", "dosage_form": "敷料",
               "thumbnail_asset_id": "7", "detail_cover_asset_id": "8", "detail_asset_ids": gallery[:1]}
    assert missing_item_fields("product", medical, has_placement=True) == []
    assert missing_item_fields("product", {**medical, "detail_asset_ids": []}, has_placement=True) == ["detail_asset_ids"]

    export = {"product_template": "export", "name": "示例", "benefit": "功效", "ingredients": "成分",
              "formula_no": "EXP-1", "description": "描述", "thumbnail_asset_id": "7", "detail_asset_ids": gallery[:3]}
    assert missing_item_fields("product", normalize_body("product", None, export), has_placement=True) == []
    assert missing_item_fields("product", {**export, "detail_asset_ids": gallery[:2]}, has_placement=True) == ["detail_asset_ids"]
    del export["thumbnail_asset_id"]
    assert missing_item_fields("product", export, has_placement=True) == ["thumbnail_asset_id"]


def test_publish_check_requires_square_packaging_and_a_separate_detail_cover(monkeypatch, tmp_path):
    """A prior private cover cannot qualify, and the 1:1 check applies only to the packaging."""
    monkeypatch.setenv("ASSET_ROOT", str(tmp_path))
    body = {"product_template": "medical", "name": "示例", "benefit": "功效", "structure": "结构",
            "applicable_scope": "范围", "registration_no": "MED-1", "dosage_form": "敷料",
            "thumbnail_asset_id": "1", "detail_cover_asset_id": "1", "detail_asset_ids": ["2"], "cover_asset_id": "9"}
    monkeypatch.setattr(checks, "item_view", lambda *_: {"draft": body, "revision": "1", "place_ids": ["1"]})
    monkeypatch.setattr(checks, "active_directory", lambda _db: {"1": {}})
    assets = {}
    for ident, size in (("1", (40, 30)), ("2", (20, 30)), ("3", (30, 30))):
        key = f"{ident}.png"
        Image.new("RGB", size).save(tmp_path / key)
        assets[ident] = Asset(id=int(ident), storage_key=key)
    monkeypatch.setattr(checks.releases, "check_assets", lambda _db, ids: {str(i): assets[str(i)] for i in ids if str(i) in assets})
    item = ContentItem(id=1, kind="product")
    _, report = checks.review_snapshot(None, item)
    assert [issue["field"] for issue in report["issues"]] == ["thumbnail_asset_id"]
    body["thumbnail_asset_id"] = "3"
    del body["detail_cover_asset_id"]
    _, report = checks.review_snapshot(None, item)
    assert [issue["field"] for issue in report["issues"]] == ["detail_cover_asset_id"]
    body["detail_cover_asset_id"] = "8"
    _, report = checks.review_snapshot(None, item)
    assert report["issues"] == [{"field": "detail_cover_asset_id", "reason": "引用的图片不可用"}]
    body["detail_cover_asset_id"] = "1"
    _, report = checks.review_snapshot(None, item)
    assert report["eligible"]
    del body["thumbnail_asset_id"]
    _, report = checks.review_snapshot(None, item)
    assert [issue["field"] for issue in report["issues"]] == ["thumbnail_asset_id"]


def test_formula_rows_normalize_search_and_leave_a_legacy_single_code_readable(monkeypatch):
    """Search can find a later row while old clients can still read formula_no."""
    codes = [{"label": "油相", "code": "DWTH2026073007"}, {"code": "TEST-SECOND"}]
    clean = normalize_body("product", None, {"name": "示例", "formula_no": "FORMER", "formula_codes": codes})
    assert clean["formula_codes"] == codes and clean["formula_no"] == "DWTH2026073007"
    assert normalize_body("product", None, {"formula_no": "OLD"}) == {"formula_no": "OLD"}
    assert normalize_body("product", None, {"formula_no": "OLD", "formula_codes": []}) == {"formula_codes": []}
    for invalid in (None, ["raw"], [{"label": "missing"}], [{"code": 1}], [{"code": "   "}]):
        with pytest.raises(AppError):
            normalize_body("product", None, {"formula_codes": invalid})

    nodes = {"1": {"level": "board", "name": "护肤"}}
    monkeypatch.setattr(public_catalog, "active_directory", lambda _db: nodes)
    monkeypatch.setattr(public_catalog.releases, "products_in_nodes", lambda *_: {1: (clean, {"1"})})
    assert public_catalog.list_products(None, None, None, "test-second", 1, 20)["total"] == 1
    details = public_catalog.product_detail(None, 1)["body"]
    assert details["formula_codes"] == codes and details["formula_no"] == "DWTH2026073007"


def test_legacy_public_templates_are_inferred_only_from_consistent_placements(monkeypatch):
    """Translate legacy fields on read, without interpreting a product filed in mixed boards as medical."""
    nodes = {"1": {"level": "board", "name": "二类"}, "2": {"level": "category", "parent_id": "1"},
             "3": {"level": "board", "name": "护肤"}, "4": {"level": "board", "name": "外贸"}}
    body = {"name": "历史产品", "formula_no": "历史注册号", "ingredients": "原结构组成", "highlights": "原适用范围",
            "benefit": "历史功效", "production_status": "已生产", "cover_asset_id": "7", "detail_asset_id": "8"}
    positions = {"2"}
    monkeypatch.setattr(public_catalog, "active_directory", lambda _db: nodes)
    monkeypatch.setattr(public_catalog.releases, "products_in_nodes", lambda *_: {1: (body, positions)})
    result = public_catalog.product_detail(None, 1)["body"]
    assert result["product_template"] == "medical"
    assert result["structure"] == "原结构组成" and result["applicable_scope"] == "原适用范围"
    assert result["registration_no"] == "历史注册号" and "dosage_form" not in result
    assert result["catalog_thumbnail_url"] == "/api/public/media/7/catalog-thumbnail"
    assert result["cover_asset_url"] == result["detail_cover_asset_url"] == "/api/public/media/7"
    assert result["detail_asset_urls"] == ["/api/public/media/8"]
    assert "product_template" not in body and "detail_cover_asset_id" not in body

    body["thumbnail_asset_id"] = "7"
    shared_cover = public_catalog.product_detail(None, 1)["body"]
    assert "detail_cover_asset_url" not in shared_cover
    assert shared_cover["cover_asset_url"] == "/api/public/media/7"

    positions.add("3")
    result = public_catalog.product_detail(None, 1)["body"]
    assert "product_template" not in result and result["formula_no"] == "历史注册号"
    positions.clear(); positions.add("4")
    result = public_catalog.product_detail(None, 1)["body"]
    assert result["product_template"] == "export" and result["description"] == "原适用范围"


@pytest.mark.parametrize(("legacy", "expected"), [
    ("（油相） DWTH001 （水相） DWTH-002 (冻干粉) DWTH_003",
     [{"label": "油相", "code": "DWTH001"}, {"label": "水相", "code": "DWTH-002"}, {"label": "冻干粉", "code": "DWTH_003"}]),
    ("AB-01\n \nAB-02", [{"code": "AB-01"}, {"code": "AB-02"}]),
    ("尚未核对 (原记录)", None),
])
def test_legacy_formula_projection_only_splits_repeated_labels_or_lines(monkeypatch, legacy, expected):
    """Old clients still receive the original text and new clients gain independently copyable entries."""
    body = {"name": "产品", "formula_no": legacy}
    monkeypatch.setattr(public_catalog, "active_directory", lambda _db: {"1": {}})
    monkeypatch.setattr(public_catalog.releases, "products_in_nodes", lambda *_: {1: (body, {"1"})})
    details = public_catalog.product_detail(None, 1)["body"]
    assert details["formula_no"] == legacy and details.get("formula_codes") == expected


def test_editor_legacy_view_uses_each_snapshots_own_placements(monkeypatch):
    """Moving a draft into 二类 must not reinterpret its existing skincare release in the editor."""
    body = {"formula_no": "MED-OLD", "ingredients": "结构", "highlights": "范围",
            "cover_asset_id": "7", "thumbnail_asset_id": "8"}
    raw = {"kind": "product", "draft": body, "live": body, "live_id": "9", "place_ids": ["1"]}
    nodes = {"1": {"level": "board", "name": "二类"}, "2": {"level": "board", "name": "护肤"}}
    monkeypatch.setattr(items.items, "get_item", lambda *_: ContentItem(id=1, kind="product"))
    monkeypatch.setattr(items.items, "release_place_ids", lambda *_: [2])
    monkeypatch.setattr(items, "item_view", lambda *_: raw)
    monkeypatch.setattr(items, "active_directory", lambda *_: nodes, raising=False)

    view = items.read_item(None, 1)
    assert view["draft"]["product_template"] == "medical" and view["draft"]["registration_no"] == "MED-OLD"
    assert view["draft"]["detail_cover_asset_id"] == "7"
    assert "product_template" not in view["live"] and "registration_no" not in body and "detail_cover_asset_id" not in body

    monkeypatch.setattr(preview, "get_item", lambda *_: ContentItem(id=1, kind="product", revision=5))
    monkeypatch.setattr(preview, "item_view", lambda *_: raw)
    monkeypatch.setattr(preview, "active_directory", lambda *_: nodes)
    monkeypatch.setattr(preview, "registered_ids", lambda _db, ids: ids)
    result = preview.saved_preview(None, 1, "5")
    assert result["body"]["detail_cover_asset_id"] == "7"
    assert result["media_urls"]["7"] == "/api/admin/media/7?item_id=1&revision=5"


@pytest.mark.parametrize("template", ["medical", "export"])
def test_explicit_template_keeps_other_templates_text_and_cover_private(monkeypatch, template):
    """Saved inactive fields must not become searchable or fetchable after a template change."""
    stored = {"product_template": template, "name": "示例", "short_benefit": "旧简述", "benefit": "功效",
              "formula_no": "ACTIVE-EXPORT", "formula_codes": [{"code": "INACTIVE-FORMULA"}],
              "highlights": "旧亮点", "production_status": "已生产", "ingredients": "成分",
              "description": "描述", "structure": "结构", "applicable_scope": "范围", "dosage_form": "剂型",
              "registration_no": "ACTIVE-MEDICAL", "thumbnail_asset_id": "4", "cover_asset_id": "5",
              "detail_asset_ids": ["6", "7", "8"] if template == "export" else ["6"]}
    body = normalize_body("product", None, stored)
    assert body == stored
    nodes = {"1": {"level": "board", "name": "护肤"}}
    monkeypatch.setattr(public_catalog, "active_directory", lambda *_: nodes)
    monkeypatch.setattr(public_catalog.releases, "products_in_nodes", lambda *_: {1: (body, {"1"})})
    public = public_catalog.product_detail(None, 1)["body"]
    common = {"name", "benefit", "product_template", "catalog_image_url", "cover_asset_url",
              "detail_asset_urls", "detail_asset_url"}
    fields = {"registration_no", "structure", "applicable_scope", "dosage_form"} if template == "medical" else {
        "formula_no", "ingredients", "description",
    }
    assert set(public) == common | fields
    assert public["cover_asset_url"] == public["catalog_image_url"] == "/api/public/media/4"
    card = public_catalog.list_products(None, None, None, None, 1, 20)["items"][0]["body"]
    assert card["short_benefit"] == "功效"
    for needle in ("INACTIVE-FORMULA", "ACTIVE-EXPORT" if template == "medical" else "ACTIVE-MEDICAL"):
        assert public_catalog.list_products(None, None, None, needle, 1, 20)["total"] == 0
    active = "ACTIVE-MEDICAL" if template == "medical" else "ACTIVE-EXPORT"
    assert public_catalog.list_products(None, None, None, active, 1, 20)["total"] == 1

    monkeypatch.setattr(public_media, "get_asset", lambda _db, ident: Asset(id=ident))
    monkeypatch.setattr(public_media, "active_directory", lambda *_: nodes)
    monkeypatch.setattr(public_media.releases, "has_eligible_placement", lambda *_: True)
    monkeypatch.setattr(public_media.releases, "media_candidates",
                        lambda *_: [(ContentItem(kind="product"), Release(id=1, body=body))])
    assert public_media.public_asset(None, 4).id == 4
    assert public_media.public_asset(None, 6).id == 6
    with pytest.raises(AppError) as error:
        public_media.public_asset(None, 5)
    assert error.value.status_code == 404

    body.update(normalize_body("product", None, {**stored, "detail_cover_asset_id": "9"}))
    detail = public_catalog.product_detail(None, 1)["body"]
    assert detail["detail_cover_asset_url"] == detail["cover_asset_url"] == "/api/public/media/9"
    assert detail["catalog_image_url"] == "/api/public/media/4"
    card = public_catalog.list_products(None, None, None, None, 1, 20)["items"][0]["body"]
    assert card["cover_asset_url"] == "/api/public/media/4" and "detail_cover_asset_url" not in card
    assert public_media.public_asset(None, 9).id == 9
    with pytest.raises(AppError) as error:
        public_media.public_asset(None, 5)
    assert error.value.status_code == 404

    body["product_template"] = "standard"
    detail = public_catalog.product_detail(None, 1)["body"]
    assert detail["cover_asset_url"] == "/api/public/media/5" and "detail_cover_asset_url" not in detail
    assert public_media.public_asset(None, 5).id == 5
    with pytest.raises(AppError) as error:
        public_media.public_asset(None, 9)
    assert error.value.status_code == 404
