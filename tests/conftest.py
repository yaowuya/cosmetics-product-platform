"""Test fixtures for an explicitly isolated real MySQL database."""
import os
import re

import pytest
from sqlalchemy import create_engine, text
from sqlalchemy.engine import make_url


@pytest.fixture
def product_draft_body():
    """Construct the minimum complete editor payload for an existing cover and long image."""
    def build(name: str, image_id: str, **fields: object) -> dict:
        return {"name": name, "short_benefit": "保湿", "benefit": "补水", "ingredients": "配方资料",
                "highlights": "轻盈", "formula_no": "TEST-42", "production_status": "待确认",
                "cover_asset_id": image_id, "detail_asset_id": image_id, **fields}

    return build


@pytest.fixture(scope="session")
def mysql_engine():
    """Reject shared, remote or non-MySQL databases before any schema writes."""
    value = os.environ.get("FP_TEST_DATABASE_URL")
    if not value:
        pytest.fail("FP_TEST_DATABASE_URL must identify a disposable loopback MySQL 8.0+ test database")
    url = make_url(value)
    if (
        url.drivername != "mysql+pymysql"
        or url.host not in {"127.0.0.1", "::1", "localhost"}
        or url.port in {None, 3306}
        or not re.fullmatch(r"fp_[a-z0-9_]+_test", url.database or "")
        or url.username != "fp_test"
    ):
        pytest.fail("Refusing to run schema tests against a non-isolated database")
    engine = create_engine(url, pool_pre_ping=True, hide_parameters=True)
    try:
        with engine.connect() as connection:
            version = connection.scalar(text("SELECT VERSION()"))
        match = re.match(r"(\d+)\.(\d+)\.", version or "")
        if "mariadb" in (version or "").lower() or not match or tuple(map(int, match.groups())) < (8, 0):
            pytest.fail("MySQL Server 8.0+ with InnoDB is required")
        yield engine
    finally:
        engine.dispose()


@pytest.fixture
def visitor_test_app(mysql_engine):
    """Give visitor HTTP tests a fresh API bound to the validated test engine."""
    from sqlalchemy.orm import Session

    from app.application import create_app
    from app.core.db import session

    def isolated_session():
        with Session(mysql_engine) as db:
            yield db

    api = create_app()
    api.dependency_overrides[session] = isolated_session
    return api


def unique_phone(seed: str) -> str:
    """Derive a unique 11-digit mainland mobile number from random hexadecimal digits."""
    number = int(seed[:16], 16)
    return f"1{3 + number % 7}{number // 7 % 10 ** 9:09d}"


@pytest.fixture
def visitor_phone():
    """Build a unique mobile number for each visitor created through the API."""
    from uuid import uuid4

    return lambda: unique_phone(uuid4().hex)


@pytest.fixture
def visitor_manager_context(mysql_engine, visitor_test_app):
    """Authenticate separate manager and editor test identities over HTTPS."""
    from uuid import uuid4

    from fastapi.testclient import TestClient
    from sqlalchemy import delete
    from sqlalchemy.orm import Session

    from app.core.security import hash_password
    from app.models import Account, Audit, UserSession, VisitorAccount, VisitorSession

    password = "local-governance-test"
    suffix = uuid4().hex
    encoded = hash_password(password)
    with Session(mysql_engine) as db, db.begin():
        identities = [
            # The manager login is a phone number so that one text can name both an admin and a visitor.
            Account(login=unique_phone(suffix), password_hash=encoded, can_manage=True, must_change_password=False),
            Account(login=f"editor-{suffix}", password_hash=encoded, can_edit=True, must_change_password=False),
        ]
        db.add_all(identities)
        db.flush()
        ids, logins = [actor.id for actor in identities], [actor.login for actor in identities]

    origin = {"Origin": "https://showcase.test"}

    def sign_in(client, login):
        token = client.get("/api/admin/login").json()["csrf_token"]
        response = client.post("/api/admin/login", json={"login": login, "password": password},
                               headers={**origin, "X-CSRF-Token": token})
        assert response.status_code == 200
        return {**origin, "X-CSRF-Token": response.json()["csrf_token"]}

    try:
        options = {"base_url": origin["Origin"], "client": (f"visitor-test-{suffix}", 50000)}
        with TestClient(visitor_test_app, **options) as manager, TestClient(visitor_test_app, **options) as editor:
            headers = sign_in(manager, logins[0])
            sign_in(editor, logins[1])
            yield manager, headers, editor
    finally:
        with Session(mysql_engine) as db, db.begin():
            from sqlalchemy import select

            visitors = list(db.scalars(select(Audit.target_id).where(
                Audit.actor_id.in_(ids), Audit.target_kind == "visitor_account",
            )))
            if visitors:
                db.execute(delete(VisitorSession).where(VisitorSession.visitor_account_id.in_(visitors)))
                db.execute(delete(VisitorAccount).where(VisitorAccount.id.in_(visitors)))
            db.execute(delete(Audit).where(Audit.actor_id.in_(ids)))
            db.execute(delete(UserSession).where(UserSession.account_id.in_(ids)))
            db.execute(delete(Account).where(Account.id.in_(ids)))


@pytest.fixture
def visitor_enabled(mysql_engine, visitor_phone):
    """Provide one enabled visitor for service and transport tests in the disposable database."""
    from sqlalchemy import delete
    from sqlalchemy.orm import Session

    from app.core.security import hash_password
    from app.models import VisitorAccount, VisitorSession

    login, pin = visitor_phone(), "012345"
    with Session(mysql_engine) as db, db.begin():
        visitor = VisitorAccount(login=login, password_hash=hash_password(pin), enabled=True)
        db.add(visitor)
        db.flush()
        ident = visitor.id
    try:
        yield login, pin
    finally:
        with Session(mysql_engine) as db, db.begin():
            db.execute(delete(VisitorSession).where(VisitorSession.visitor_account_id == ident))
            db.execute(delete(VisitorAccount).where(VisitorAccount.id == ident))


@pytest.fixture
def visitor_headers(visitor_enabled, visitor_test_app):
    """Use a genuine visitor session when testing published projections and media."""
    from fastapi.testclient import TestClient

    login, pin = visitor_enabled
    with TestClient(visitor_test_app, base_url="https://showcase.test") as client:
        issued = client.post("/api/public/access/login", json={"login": login, "password": pin, "client": "miniapp"})
        assert issued.status_code == 200
        return {"Authorization": f"Bearer {issued.json()['access_token']}"}
