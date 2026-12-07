"""backend/tests/test_auth.py"""
import pytest

from app.core.config import Settings
from app.core.security import validate_auth_settings


def _clear_caches() -> None:
    from app.api.deps import get_services
    from app.core.config import get_settings

    get_settings.cache_clear()
    get_services.cache_clear()


@pytest.fixture
def auth_client(tmp_path, monkeypatch):
    """API client with Basic auth enabled and the same isolated data dir as `client`."""
    monkeypatch.setenv("DATA_DIR", str(tmp_path / "data"))
    monkeypatch.setenv("GEMINI_API_KEY", "")
    monkeypatch.setenv("ML_ENABLED", "false")
    monkeypatch.setenv("LOCAL_LLM_ENABLED", "false")
    monkeypatch.setenv("AUTH_ENABLED", "true")
    monkeypatch.setenv("AUTH_USERNAME", "tester")
    monkeypatch.setenv("AUTH_PASSWORD", "s3cret")

    _clear_caches()

    from fastapi.testclient import TestClient

    from app.main import app

    with TestClient(app) as c:
        yield c

    _clear_caches()


def test_health_is_public_and_reports_auth(auth_client):
    r = auth_client.get("/api/health")
    assert r.status_code == 200
    assert r.json()["auth_required"] is True


def test_protected_endpoints_require_credentials(auth_client):
    r = auth_client.get("/api/framework")
    assert r.status_code == 401
    assert r.headers["www-authenticate"].startswith("Basic")

    assert auth_client.get("/api/framework", auth=("tester", "wrong")).status_code == 401
    assert auth_client.get("/api/framework", auth=("someone", "s3cret")).status_code == 401
    assert auth_client.get("/api/framework", auth=("tester", "s3cret")).status_code == 200


def test_auth_me_returns_username(auth_client):
    assert auth_client.get("/api/auth/me").status_code == 401
    r = auth_client.get("/api/auth/me", auth=("tester", "s3cret"))
    assert r.status_code == 200
    assert r.json() == {"username": "tester"}


def test_auth_disabled_keeps_api_open(client):
    assert client.get("/api/health").json()["auth_required"] is False
    assert client.get("/api/framework").status_code == 200


def test_enabled_auth_requires_a_password():
    with pytest.raises(RuntimeError, match="AUTH_PASSWORD"):
        validate_auth_settings(Settings(auth_enabled=True, auth_username="tester", auth_password=""))
