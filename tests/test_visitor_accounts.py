"""Visitor account inputs and governance are separate from administrative identities."""
import pytest
from pydantic import ValidationError


def test_manual_pin_is_a_six_digit_string():
    from app.schemas.visitors import NewVisitorAccount

    manual = {"login": "  13800138000  ", "password_mode": "manual"}
    assert NewVisitorAccount(**manual, password="012345").password == "012345"
    assert NewVisitorAccount(**manual, password="012345").login == "13800138000"
    for invalid in (123456, "12345", "1234567", "１２３４５６", "12345 ", None):
        with pytest.raises(ValidationError):
            NewVisitorAccount(**manual, password=invalid)
    with pytest.raises(ValidationError):
        NewVisitorAccount(login="13800138000", password_mode="generate", password="654321")


def test_new_visitor_login_is_a_mainland_mobile_number():
    from app.schemas.visitors import NewVisitorAccount

    for accepted in ("13800138000", " 13900139000 ", "19912345678"):
        assert NewVisitorAccount(login=accepted, password_mode="generate").login == accepted.strip()
    for rejected in ("reader", "1380013800", "138001380001", "12800138000", "10800138000", "1380013800a",
                     "１３８００１３８０００", 13800138000, "+8613800138000", "138 0013 8000", ""):
        with pytest.raises(ValidationError):
            NewVisitorAccount(login=rejected, password_mode="generate")


def test_sign_in_still_accepts_any_login_text():
    from app.schemas.visitors import VisitorSignIn

    assert VisitorSignIn(login=" reader ", password="012345", client="h5").login == "reader"


def test_create_disabled_and_forbid_editor(visitor_manager_context):
    manager, headers, editor = visitor_manager_context
    path = "/api/admin/visitor-accounts"
    # The same text can identify one admin and a different visitor.
    admin = manager.get("/api/admin/me").json()
    payload = {"login": admin["login"], "password_mode": "manual", "password": "012345"}
    assert editor.get(path).status_code == 403
    assert editor.post(path, json=payload).status_code == 403
    assert manager.post(path, json=payload).status_code == 403
    opened = manager.post(path, json=payload, headers=headers)
    assert opened.status_code == 201
    created = opened.json()
    assert created == {"id": created["id"], "login": payload["login"], "enabled": False, "password": "012345"}
    assert manager.post(path, json=payload, headers=headers).status_code == 409
    listed = manager.get(path, params={"page": 1, "page_size": 100}).json()
    match = next(row for row in listed["items"] if row["id"] == created["id"])
    assert match == {"id": created["id"], "login": payload["login"], "enabled": False}


def test_create_rejects_login_that_is_not_a_phone_number(visitor_manager_context):
    manager, headers, editor = visitor_manager_context
    path = "/api/admin/visitor-accounts"
    payload = {"login": "reader", "password_mode": "manual", "password": "012345"}
    assert editor.post(path, json=payload).status_code == 403
    rejected = manager.post(path, json=payload, headers=headers)
    assert rejected.status_code == 422 and rejected.json()["code"] == "invalid_input"
    assert manager.post(path, headers=headers, json={**payload, "login": "13800138000"}).status_code == 201
    # Sign-in is unchanged: a login that is not a phone number still gets the generic 401.
    sign_in = manager.post("/api/public/access/login", json={"login": "reader", "password": "012345", "client": "miniapp"})
    assert sign_in.status_code == 401 and sign_in.json()["code"] == "invalid_visitor_login"


def test_visitor_governance_actions_have_scoped_password_free_audit(visitor_manager_context, visitor_phone):
    manager, headers, editor = visitor_manager_context
    create = "/api/admin/visitor-accounts"
    opened = manager.post(create, headers=headers, json={
        "login": visitor_phone(), "password_mode": "manual", "password": "012345",
    })
    assert opened.status_code == 201
    ident = opened.json()["id"]
    target = f"{create}/{ident}"
    for state in (True, True, False):
        reply = manager.patch(target, headers=headers, json={"enabled": state})
        assert reply.status_code == 200 and reply.json()["enabled"] is state
    assert manager.patch(target, headers=headers, json={"can_manage": True}).status_code == 422
    reset = f"{target}/reset-password"
    assert manager.post(reset, headers=headers, json={"password_mode": "manual", "password": "012345"}).status_code == 422
    changed = manager.post(reset, headers=headers, json={"password_mode": "generate"})
    assert changed.status_code == 200
    pin = changed.json()["password"]
    assert len(pin) == 6 and pin.isascii() and pin.isdigit() and pin != "012345"
    assert changed.json()["enabled"] is False
    filters = {"target_kind": "visitor_account", "target_id": ident}
    audit = manager.get("/api/admin/audit", params=filters).json()
    assert {entry["action"] for entry in audit["items"]} == {
        "visitor_created", "visitor_enabled", "visitor_disabled", "visitor_password_reset",
    }
    assert audit["total"] == 4
    assert all(set(entry["details"]) <= {"login", "enabled"} for entry in audit["items"])
    assert editor.get("/api/admin/audit", params=filters).json()["total"] == 0
