"""HTTP Basic authentication for the API."""
import secrets

from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPBasic, HTTPBasicCredentials

from app.core.config import Settings, get_settings

_basic = HTTPBasic(auto_error=False)


def validate_auth_settings(settings: Settings) -> None:
    """Fail fast when auth is enabled but no usable credentials are configured."""
    if settings.auth_enabled and (not settings.auth_username or not settings.auth_password):
        raise RuntimeError(
            "AUTH_ENABLED=true requires both AUTH_USERNAME and AUTH_PASSWORD to be set."
        )


def require_auth(
    credentials: HTTPBasicCredentials | None = Depends(_basic),
    settings: Settings = Depends(get_settings),
) -> str | None:
    """Validate the Authorization header when auth is enabled.

    Returns the username, or None when auth is disabled. The comparison is
    timing-safe so a wrong password cannot be guessed byte by byte.
    """
    if not settings.auth_enabled:
        return None

    username = credentials.username if credentials else ""
    password = credentials.password if credentials else ""
    user_ok = secrets.compare_digest(username, settings.auth_username)
    pass_ok = secrets.compare_digest(password, settings.auth_password)
    valid = credentials is not None and user_ok and pass_ok
    if not valid:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or missing credentials.",
            headers={"WWW-Authenticate": f'Basic realm="{settings.auth_realm}"'},
        )
    return username
