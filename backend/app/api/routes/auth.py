"""backend/app/api/routes/auth.py"""
from fastapi import APIRouter, Depends

from app.core.security import require_auth

router = APIRouter(prefix="/auth", tags=["auth"])


@router.get("/me")
def me(username: str | None = Depends(require_auth)):
    """Cheap protected endpoint the frontend uses to validate credentials."""
    return {"username": username}
