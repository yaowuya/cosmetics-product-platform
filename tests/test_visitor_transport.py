"""H5 cookies and native bearer tokens use one backend access session store."""
from concurrent.futures import ThreadPoolExecutor
from queue import Queue
from threading import Barrier, Event

from fastapi.testclient import TestClient

from app.application import create_app
from app.controllers.public import access
from app.core.db import session
from app.core.errors import AppError

LOGIN = "/api/public/access/login"
ME = "/api/public/access/me"
LOGOUT = "/api/public/access/logout"
ORIGIN = "https://showcase.test"


def test_visitor_challenge_requires_https_and_invalid_inputs_are_sanitized():
    api = create_app()
    api.dependency_overrides[session] = lambda: None
    with TestClient(api, base_url="http://showcase.test") as insecure:
        assert insecure.get(LOGIN).status_code == 403
    with TestClient(api, base_url=ORIGIN) as client:
        first = client.get(LOGIN)
        assert first.status_code == 200
        for attr in ("Secure", "HttpOnly", f"Path={LOGIN}"):
            assert attr in first.headers["Set-Cookie"]
        invalid = client.post(LOGIN, json={"login": "13800000000", "password": "private-input", "client": "h5"})
        assert invalid.status_code == 422
        assert "private-input" not in invalid.text
        assert invalid.headers["Cache-Control"] == "private, no-store"
        extra = client.post(LOGIN, json={"login": "13800000000", "password": "012345", "client": "h5",
                                         "unexpected-sensitive-name": "hidden"})
        assert extra.status_code == 422 and "unexpected-sensitive-name" not in extra.text


def test_unexpected_h5_login_error_is_private_and_clears_challenge():
    """Return a generic, non-cacheable 500 and expire the spent browser challenge."""
    from sqlalchemy.orm import Session

    api = create_app()

    def unbound_session():
        with Session() as db:
            yield db

    api.dependency_overrides[session] = unbound_session
    with TestClient(api, base_url=ORIGIN, raise_server_exceptions=False) as browser:
        nonce = browser.get(LOGIN).json()["csrf_token"]
        response = browser.post(LOGIN, json={"login": "13800000000", "password": "012345", "client": "h5"},
                                headers={"Origin": ORIGIN, "X-CSRF-Token": nonce})
        assert response.status_code == 500
        assert response.text == "Internal Server Error"
        assert response.headers.get("Cache-Control") == "private, no-store"
        expired_cookie = response.headers.get("Set-Cookie", "")
        assert expired_cookie.startswith("showcase_visitor_challenge=")
        assert "Max-Age=0" in expired_cookie and f"Path={LOGIN}" in expired_cookie


def test_h5_challenge_can_only_be_consumed_once():
    from app.controllers.public.access import LoginChallenges

    challenges = LoginChallenges()
    issued = challenges.issue()
    assert challenges.consume(issued)
    assert not challenges.consume(issued)
    assert challenges.consume(challenges.issue())


def test_public_login_rejects_requests_above_per_app_capacity(monkeypatch):
    """Hold admitted work in memory and check that overload stays out of the database."""
    api = create_app()
    other_api = create_app()
    at_capacity = Barrier(5, timeout=5)
    at_cleanup = Barrier(5, timeout=5)
    release = Event()
    finish_cleanup = Event()
    session_opens = Queue()
    held_login, exceptional_login = "13800000001", "13800000002"

    def fake_session():
        session_opens.put(None)
        try:
            yield None
        finally:
            if not finish_cleanup.is_set():
                at_cleanup.wait()
                assert finish_cleanup.wait(timeout=5), "The held sessions were not released"

    def fake_sign_in(_db, login, _password, _previous):
        if login in (held_login, exceptional_login):
            at_capacity.wait()
            assert release.wait(timeout=5), "The held sign-ins were not released"
        if login == exceptional_login:
            raise RuntimeError("Synthetic sign-in failure")
        raise AppError(401, "invalid_visitor_login", "访问账号或密码错误")

    api.dependency_overrides[session] = fake_session
    other_api.dependency_overrides[session] = lambda: None
    monkeypatch.setattr(access.visitor_auth, "sign_in", fake_sign_in)
    native_body = {"login": held_login, "password": "012345", "client": "miniapp"}
    browser_body = {"login": "13800000003", "password": "012345", "client": "h5"}
    native_probe = {**browser_body, "client": "miniapp"}

    with TestClient(api, base_url=ORIGIN, raise_server_exceptions=False) as native, \
            TestClient(api, base_url=ORIGIN) as browser, ThreadPoolExecutor(max_workers=4) as workers:
        exceptional_body = {**native_body, "login": exceptional_login}
        attempts = [workers.submit(native.post, LOGIN, json=body) for body in [native_body] * 3 + [exceptional_body]]
        try:
            at_capacity.wait()
            nonce = browser.get(LOGIN).json()["csrf_token"]
            headers = {"Origin": ORIGIN, "X-CSRF-Token": nonce}
            wrong_origin = {**headers, "Origin": "https://different.invalid"}
            assert browser.post(LOGIN, json=browser_body, headers=wrong_origin).status_code == 403

            busy = browser.post(LOGIN, json=browser_body, headers=headers)
            assert busy.status_code == 503
            assert busy.json()["code"] == "visitor_login_busy"
            assert busy.headers["Retry-After"] == "1"
            assert busy.headers["Cache-Control"] == "private, no-store"
            assert "Max-Age=0" in busy.headers["Set-Cookie"]
            assert session_opens.qsize() == 4

            with TestClient(other_api, base_url=ORIGIN) as independent:
                assert independent.post(LOGIN, json=native_probe).status_code == 401

            release.set()
            at_cleanup.wait()
            assert native.post(LOGIN, json=native_probe).status_code == 503
            assert session_opens.qsize() == 4
        finally:
            release.set()
            finish_cleanup.set()

        assert [attempt.result(timeout=5).status_code for attempt in attempts] == [401, 401, 401, 500]
        reused = [workers.submit(native.post, LOGIN, json=native_body) for _ in range(4)]
        at_capacity.wait()
        assert [attempt.result(timeout=5).status_code for attempt in reused] == [401] * 4


def test_login_returns_committed_profile_without_another_transaction(
    mysql_engine, visitor_enabled, visitor_test_app, monkeypatch,
):
    """Return the committed profile and a usable token with implicit transactions disabled."""
    from sqlalchemy.orm import Session

    login, pin = visitor_enabled

    def explicit_session():
        with Session(mysql_engine, autobegin=False) as db:
            yield db

    with TestClient(visitor_test_app, base_url=ORIGIN) as client:
        with monkeypatch.context() as overrides:
            overrides.setitem(visitor_test_app.dependency_overrides, session, explicit_session)
            issued = client.post(LOGIN, json={"login": login, "password": pin, "client": "miniapp"})
        assert issued.status_code == 200
        result = issued.json()
        assert result["login"] == login
        profile = client.get(ME, headers={"Authorization": f"Bearer {result['access_token']}"})
        assert profile.status_code == 200
        assert profile.json() == {key: result[key] for key in ("id", "login", "expires_at")}


def test_transport_rejects_untrusted_h5_and_separates_sessions(visitor_enabled, visitor_test_app):
    login, pin = visitor_enabled
    with TestClient(visitor_test_app, base_url=ORIGIN) as browser, \
            TestClient(visitor_test_app, base_url=ORIGIN) as native:
        body = {"login": login, "password": pin, "client": "h5"}
        csrf = browser.get(LOGIN).json()["csrf_token"]
        rejected = browser.post(LOGIN, json=body, headers={"Origin": "https://different.invalid", "X-CSRF-Token": csrf})
        assert rejected.status_code == 403 and "access_token" not in rejected.json()
        accepted = browser.post(LOGIN, json=body, headers={"Origin": ORIGIN, "X-CSRF-Token": csrf})
        assert accepted.status_code == 200
        assert "access_token" not in accepted.json()
        cookie = next(value for value in accepted.headers.get_list("set-cookie") if value.startswith("showcase_visitor_session="))
        for flag in ("HttpOnly", "Secure", "SameSite=lax", "Path=/api/public/"):
            assert flag in cookie
        assert "Domain=" not in cookie
        assert browser.get("/api/admin/me").status_code == 401

        issued = native.post(LOGIN, json={**body, "client": "miniapp"})
        assert issued.status_code == 200 and "Set-Cookie" not in issued.headers
        bearer = {"Authorization": f"Bearer {issued.json()['access_token']}"}
        assert native.get(ME, headers=bearer).json()["login"] == login
        assert native.get("/api/admin/me", headers=bearer).status_code == 401
        assert browser.get(ME, headers=bearer).status_code == 401
        profile = browser.get(ME).json()
        assert profile["expires_at"] == accepted.json()["expires_at"]
        assert browser.post(LOGOUT).status_code == 403
        assert browser.post(LOGOUT, headers={"Origin": ORIGIN, "X-CSRF-Token": profile["csrf_token"]}).status_code == 204
        assert browser.get(ME).status_code == 401
        assert native.get(ME, headers=bearer).status_code == 200
        assert native.post(LOGOUT, headers=bearer).status_code == 204
        assert native.get(ME, headers=bearer).status_code == 401


def test_disable_and_reset_revoke_both_client_sessions(visitor_manager_context, visitor_test_app, visitor_phone):
    manager, headers, _ = visitor_manager_context
    base = "/api/admin/visitor-accounts"
    old_pin, new_pin = "123456", "012345"
    login = visitor_phone()
    opened = manager.post(base, headers=headers, json={"login": login, "password_mode": "manual", "password": old_pin})
    assert opened.status_code == 201
    target = f"{base}/{opened.json()['id']}"

    def browser_login(browser, pin):
        nonce = browser.get(LOGIN).json()["csrf_token"]
        return browser.post(LOGIN, json={"login": login, "password": pin, "client": "h5"},
                            headers={"Origin": ORIGIN, "X-CSRF-Token": nonce})

    def native_login(native, pin):
        return native.post(LOGIN, json={"login": login, "password": pin, "client": "miniapp"})

    with TestClient(visitor_test_app, base_url=ORIGIN) as browser, TestClient(visitor_test_app, base_url=ORIGIN) as native:
        assert browser_login(browser, old_pin).status_code == 403
        assert native_login(native, old_pin).status_code == 403
        assert manager.patch(target, headers=headers, json={"enabled": True}).status_code == 200
        assert browser_login(browser, old_pin).status_code == 200
        token = native_login(native, old_pin).json()["access_token"]
        bearer = {"Authorization": f"Bearer {token}"}
        assert native.get(ME, headers=bearer).status_code == 200
        assert manager.patch(target, headers=headers, json={"enabled": False}).status_code == 200
        assert browser.get(ME).status_code == 401
        assert native.get(ME, headers=bearer).status_code == 401
        # Revoking an old client session does not close the published catalog.
        assert browser.get("/api/public/catalog").status_code == 200
        assert manager.patch(target, headers=headers, json={"enabled": True}).status_code == 200
        assert native.get(ME, headers=bearer).status_code == 401

        assert browser_login(browser, old_pin).status_code == 200
        token = native_login(native, old_pin).json()["access_token"]
        bearer = {"Authorization": f"Bearer {token}"}
        reset = manager.post(f"{target}/reset-password", headers=headers,
                             json={"password_mode": "manual", "password": new_pin})
        assert reset.status_code == 200 and reset.json()["enabled"] is True
        assert browser.get(ME).status_code == 401
        assert native.get(ME, headers=bearer).status_code == 401
        assert native_login(native, old_pin).status_code == 401
        assert browser_login(browser, new_pin).status_code == 200


def test_failed_attempts_share_pause_and_retry_header(visitor_enabled, visitor_test_app):
    login, _ = visitor_enabled
    body = {"login": login, "password": "999999"}
    with TestClient(visitor_test_app, base_url=ORIGIN) as browser, TestClient(visitor_test_app, base_url=ORIGIN) as native:
        for _ in range(3):
            assert native.post(LOGIN, json={**body, "client": "miniapp"}).status_code == 401
        for expected in (401, 429):
            nonce = browser.get(LOGIN).json()["csrf_token"]
            result = browser.post(LOGIN, json={**body, "client": "h5"},
                                  headers={"Origin": ORIGIN, "X-CSRF-Token": nonce})
            assert result.status_code == expected
            assert "Max-Age=0" in result.headers["Set-Cookie"]
        assert int(result.headers["Retry-After"]) == 900
        assert native.post(LOGIN, json={**body, "client": "miniapp"}).status_code == 429
