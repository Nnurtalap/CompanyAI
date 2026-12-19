from datetime import UTC, datetime
from uuid import UUID

import jwt
from fastapi import Depends, HTTPException, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.ext.asyncio import AsyncSession

from app.db import get_db
from app.models import AuthSession, User
from app.security.crypto import decode

bearer = HTTPBearer(auto_error=False)


async def current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer),
    db: AsyncSession = Depends(get_db),
) -> User:
    try:
        if credentials is None:
            raise ValueError()
        payload = decode(credentials.credentials, "access")
        session = await db.get(AuthSession, UUID(payload["sid"]))
        user = await db.get(User, UUID(payload["sub"]))
        if (
            not session
            or session.revoked
            or session.expires_at <= datetime.now(UTC)
            or not user
            or session.user_id != user.id
            or not user.is_active
            or user.is_deleted
            or not user.hashed_password
        ):
            raise ValueError()
        return user
    except (jwt.InvalidTokenError, ValueError, KeyError) as exc:
        raise HTTPException(
            401, "Требуется авторизация", headers={"WWW-Authenticate": "Bearer"}
        ) from exc


async def admin_user(user: User = Depends(current_user)) -> User:
    if user.role != "admin":
        raise HTTPException(403, "Требуется роль администратора")
    return user


async def refresh_rate_limit(request: Request):
    try:
        payload = decode(request.cookies.get("refresh_token", ""), "refresh")
        session_id = UUID(payload["sid"])
    except (jwt.InvalidTokenError, ValueError, KeyError):
        return await rate_limit(request)
    await enforce_limit(request, f"refresh:session:{session_id}")


async def user_rate_limit(request: Request, user: User = Depends(current_user)):
    # Employees behind one reverse proxy must not consume each other's request allowance.
    route = request.scope["route"].path
    await enforce_limit(request, f"{route}:user:{user.id}")


async def rate_limit(request: Request):
    # Use the route template to avoid a new bucket for every dialog.
    scope = request.client.host if request.client else "unknown"
    route = request.scope["route"].path
    await enforce_limit(request, f"{route}:{scope}")


async def enforce_limit(request: Request, bucket: str):
    key = f"rate:{bucket}"
    script = "local n=redis.call('INCR',KEYS[1]); if n==1 then redis.call('EXPIRE',KEYS[1],60) end; return n"
    try:
        count = await request.app.state.redis.eval(script, 1, key)
    except Exception as exc:
        raise HTTPException(503, "Сервис защиты временно недоступен") from exc
    if count > 30:
        raise HTTPException(429, "Слишком много запросов", headers={"Retry-After": "60"})
