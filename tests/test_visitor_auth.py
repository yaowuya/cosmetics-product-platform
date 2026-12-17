"""The same persisted lock and fixed session expiry apply to both entry points."""
from datetime import datetime, timedelta

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.errors import AppError
from app.models import VisitorAccount


def test_visitor_pause_policy():
    from app.core.security import hash_password
    from app.services.visitor_auth import _login_error

    now = datetime(2030, 1, 1)
    visitor = VisitorAccount(login="reader", password_hash=hash_password("012345"), enabled=True, failed_attempts=0)
    for expected in (401, 401, 401, 401, 429):
        assert _login_error(visitor, "999999", now).status_code == expected
    assert visitor.locked_until == now + timedelta(minutes=15)
    paused = _login_error(visitor, "012345", now + timedelta(seconds=1))
    assert paused.status_code == 429 and paused.retry_after == 899
    assert _login_error(visitor, "012345", visitor.locked_until) is None
    assert visitor.failed_attempts == 0 and visitor.locked_until is None


def test_fifth_failure_is_persisted(mysql_engine, visitor_enabled, monkeypatch):
    from app.services import visitor_auth

    login, pin = visitor_enabled
    now = datetime(2030, 1, 1)
    monkeypatch.setattr(visitor_auth, "_now", lambda: now)
    for expected in (401, 401, 401, 401, 429):
        with Session(mysql_engine) as db, pytest.raises(AppError) as rejected:
            visitor_auth.sign_in(db, login, "999999", None)
        assert rejected.value.status_code == expected
    with Session(mysql_engine) as db:
        row = db.scalar(select(VisitorAccount).where(VisitorAccount.login == login))
        assert row.failed_attempts == 5
        assert row.locked_until == now + timedelta(minutes=15)
    with Session(mysql_engine) as db, pytest.raises(AppError) as paused:
        visitor_auth.sign_in(db, login, pin, None)
    assert paused.value.retry_after == 900

    now += timedelta(minutes=15)
    expires_at = now + timedelta(hours=48)
    with Session(mysql_engine) as db:
        profile, token = visitor_auth.sign_in(db, login, pin, None)
        assert profile["expires_at"] == expires_at.isoformat() + "Z"
    now += timedelta(hours=47, minutes=59)
    with Session(mysql_engine) as db:
        _, stored = visitor_auth.current_session(db, token)
        assert stored.expires_at == expires_at
    now += timedelta(minutes=1)
    with Session(mysql_engine) as db, pytest.raises(AppError) as expired:
        visitor_auth.current_session(db, token)
    assert expired.value.status_code == 401


def test_two_clients_serialize_the_final_failed_attempts(mysql_engine, visitor_enabled):
    """Both transactions persist their attempt, even when they start together."""
    from concurrent.futures import ThreadPoolExecutor
    from threading import Barrier

    from app.services.visitor_auth import sign_in

    login, _ = visitor_enabled
    with Session(mysql_engine) as db, db.begin():
        visitor = db.scalar(select(VisitorAccount).where(VisitorAccount.login == login))
        visitor.failed_attempts = 3
    start = Barrier(2, timeout=10)

    def fail_login():
        with Session(mysql_engine) as db:
            start.wait()
            with pytest.raises(AppError) as rejected:
                sign_in(db, login, "999999", None)
            return rejected.value.status_code

    with ThreadPoolExecutor(max_workers=2) as pool:
        both = [pool.submit(fail_login) for _ in range(2)]
        assert sorted(job.result(timeout=10) for job in both) == [401, 429]
    with Session(mysql_engine) as db:
        visitor = db.scalar(select(VisitorAccount).where(VisitorAccount.login == login))
        assert visitor.failed_attempts == 5 and visitor.locked_until is not None


def test_distinct_accounts_can_sign_in_concurrently(mysql_engine, visitor_enabled, visitor_manager_context, visitor_phone):
    """First sign-ins for independent accounts should both commit their sessions."""
    from concurrent.futures import ThreadPoolExecutor
    from threading import Barrier

    from app.services.visitor_auth import sign_in

    manager, headers, _ = visitor_manager_context
    base = "/api/admin/visitor-accounts"
    login = visitor_phone()
    opened = manager.post(base, headers=headers, json={"login": login, "password_mode": "manual", "password": "432109"})
    assert opened.status_code == 201
    assert manager.patch(f"{base}/{opened.json()['id']}", headers=headers, json={"enabled": True}).status_code == 200
    start = Barrier(2, timeout=10)

    def login_now(credentials):
        with Session(mysql_engine) as db:
            start.wait()
            profile, _ = sign_in(db, *credentials, None)
            return profile["login"]

    with ThreadPoolExecutor(max_workers=2) as pool:
        assert list(pool.map(login_now, [visitor_enabled, (login, "432109")])) == [visitor_enabled[0], login]
