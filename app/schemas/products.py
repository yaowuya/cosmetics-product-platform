"""Published product templates and read-only compatibility for earlier releases."""
import re
from collections.abc import Iterable


BOARD_TEMPLATES = {"二类": "medical", "外贸": "export"}
PRODUCT_TEMPLATES = frozenset({"standard", *BOARD_TEMPLATES.values()})
PRODUCT_GALLERY_MAX = 20
GALLERY_BOUNDS = {"medical": (1, PRODUCT_GALLERY_MAX), "export": (3, PRODUCT_GALLERY_MAX)}
_LEGACY_LABELED_CODE = re.compile(r"(?:（([^（）\r\n]+)）|\(([^()\r\n]+)\))\s*([A-Za-z0-9][A-Za-z0-9._/-]*)")
_LEGACY_FIELDS = {
    "medical": {"structure": "ingredients", "applicable_scope": "highlights", "registration_no": "formula_no"},
    "export": {"description": "highlights"},
}


def gallery_bounds(body: dict) -> tuple[int, int]:
    """Return the gallery limits for the stored template, including legacy products."""
    return GALLERY_BOUNDS.get(body.get("product_template"), (1, PRODUCT_GALLERY_MAX))


def _placement_template(position: str, nodes: dict[str, dict]) -> str | None:
    # Active directory nodes have already been validated as a tree with three tiers.
    while (node := nodes.get(position)) is not None:
        if node.get("level") == "board":
            return BOARD_TEMPLATES.get(node.get("name"), "standard")
        position = node.get("parent_id")
    return None


def _inferred_template(positions: Iterable[str], nodes: dict[str, dict]) -> str | None:
    templates = {value for position in positions if (value := _placement_template(position, nodes)) is not None}
    for template in GALLERY_BOUNDS:
        if templates == {template}:
            return template
    return None


def _labeled_code(match: re.Match) -> dict[str, str]:
    return {"label": (match[1] or match[2]).strip(), "code": match[3]}


def _legacy_formula_rows(value: str) -> list[dict[str, str]]:
    # Split inline labels only if they account for the entire legacy string.
    rows = []
    end = 0
    for match in _LEGACY_LABELED_CODE.finditer(value):
        if value[end:match.start()].strip():
            break
        rows.append(_labeled_code(match))
        end = match.end()
    if len(rows) > 1 and not value[end:].strip():
        return rows

    lines = [line.strip() for line in value.splitlines() if line.strip()]
    if len(lines) > 1:
        return [_labeled_code(match) if (match := _LEGACY_LABELED_CODE.fullmatch(line)) else {"code": line}
                for line in lines]
    return [{"code": value}] if value else []


def formula_rows(body: dict) -> list[dict[str, str]]:
    """Prefer structured entries, including an empty list, over a flat historical value."""
    if "formula_codes" in body:
        return body["formula_codes"]
    return _legacy_formula_rows(body.get("formula_no") or "")


def present_product(body: dict, positions: Iterable[str], nodes: dict[str, dict]) -> dict:
    """Project a legacy product's display format and fields without changing the stored snapshot."""
    result = dict(body)
    if "product_template" not in body and (template := _inferred_template(positions, nodes)):
        result["product_template"] = template
        for current, old in _LEGACY_FIELDS[template].items():
            if old in body:
                result.setdefault(current, body[old])
        # This snapshot's old cover was public. Expose it in the new role only if it is independent.
        cover = body.get("cover_asset_id")
        if cover and cover != body.get("thumbnail_asset_id"):
            result["detail_cover_asset_id"] = cover
        else:
            result.pop("detail_cover_asset_id", None)
    if (body.get("product_template") not in GALLERY_BOUNDS and result.get("product_template") != "medical"
            and "formula_codes" not in body):
        rows = formula_rows(body)
        if len(rows) > 1:
            result["formula_codes"] = rows
    return result
