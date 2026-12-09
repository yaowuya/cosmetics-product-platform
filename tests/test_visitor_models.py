"""Visitor credentials and sessions have their own storage and constraints."""
from app.models import Base


def test_visitor_metadata():
    account = Base.metadata.tables["visitor_account"]
    session = Base.metadata.tables["visitor_session"]
    assert str(account.c.enabled.server_default.arg) == "0"
    assert {constraint.name for constraint in account.constraints} >= {
        "uq_visitor_account_login", "ck_visitor_failed_attempts",
    }
    assert session.c.token_hash.primary_key
    assert next(iter(session.c.visitor_account_id.foreign_keys)).target_fullname == "visitor_account.id"
    assert [column.name for column in next(iter(session.indexes)).columns] == [
        "visitor_account_id", "expires_at",
    ]
