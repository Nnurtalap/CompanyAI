from fastapi import APIRouter, Depends, Request, Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.db import get_db
from app.dependencies import current_user, rate_limit, refresh_rate_limit, user_rate_limit
from app.models import User
from app.schemas.contracts import (
    AcceptInvite,
    AuthOut,
    Login,
    PasswordChange,
    ProfilePatch,
    Register,
    UserOut,
)
from app.schemas.features import ForgotPassword, ResetPassword
from app.services import auth

router = APIRouter(prefix="/auth", tags=["Authentication"])


@router.post(
    "/register", response_model=AuthOut, status_code=201, dependencies=[Depends(rate_limit)]
)
async def register(data: Register, response: Response, db: AsyncSession = Depends(get_db)):
    return await auth.register(db, data, response)


@router.post("/login", response_model=AuthOut, dependencies=[Depends(rate_limit)])
async def login(data: Login, response: Response, db: AsyncSession = Depends(get_db)):
    return await auth.login(db, data, response)


@router.post("/refresh", response_model=AuthOut, dependencies=[Depends(refresh_rate_limit)])
async def refresh(request: Request, response: Response, db: AsyncSession = Depends(get_db)):
    return await auth.refresh(db, request, response)


@router.post("/logout", status_code=204)
async def logout(request: Request, db: AsyncSession = Depends(get_db)):
    response = Response(status_code=204)
    await auth.logout(db, request, response)
    return response


@router.post("/accept-invite", response_model=AuthOut, dependencies=[Depends(rate_limit)])
async def accept(data: AcceptInvite, response: Response, db: AsyncSession = Depends(get_db)):
    return await auth.accept_invite(db, data, response)


@router.get("/me", response_model=UserOut)
async def me(user: User = Depends(current_user)):
    return user


@router.patch("/me", response_model=UserOut)
async def profile(
    data: ProfilePatch, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)
):
    user.full_name = data.full_name
    await db.commit()
    return user


@router.put("/password", status_code=204, dependencies=[Depends(user_rate_limit)])
async def change_password(
    data: PasswordChange, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)
):
    await auth.change_password(db, user, data)


@router.post("/forgot-password", status_code=202, dependencies=[Depends(rate_limit)])
async def forgot_password(data: ForgotPassword, db: AsyncSession = Depends(get_db)):
    from datetime import UTC, datetime, timedelta

    from fastapi import HTTPException
    from sqlalchemy import select, update

    from app.config import get_settings
    from app.models import PasswordReset
    from app.security.crypto import digest, random_token
    from app.services.mail import send_mail

    settings = get_settings()
    if not settings.smtp_host:
        raise HTTPException(
            503, "Восстановление по почте пока не настроено. Обратитесь к администратору."
        )
    user = await db.scalar(
        select(User).where(User.email == str(data.email).lower(), User.is_active, ~User.is_deleted)
    )
    if user and user.hashed_password:
        await db.scalar(select(User).where(User.id == user.id).with_for_update())
        await db.execute(
            update(PasswordReset).where(PasswordReset.user_id == user.id).values(consumed=True)
        )
        value = random_token()
        db.add(
            PasswordReset(
                user_id=user.id,
                token_hash=digest(value),
                expires_at=datetime.now(UTC) + timedelta(minutes=30),
            )
        )
        await db.commit()
        await send_mail(
            user.email,
            "Восстановление доступа CompanyAI",
            f"Установите новый пароль по ссылке (30 минут):\n{settings.frontend_origin}/reset-password#token={value}",
        )
    return {
        "message": "Если аккаунт существует и доступен, письмо с инструкциями будет отправлено."
    }


@router.post("/reset-password", status_code=204, dependencies=[Depends(rate_limit)])
async def reset_password(data: ResetPassword, db: AsyncSession = Depends(get_db)):
    from datetime import UTC, datetime

    from fastapi import HTTPException
    from sqlalchemy import select, update

    from app.models import AuthSession, PasswordReset
    from app.security.crypto import digest, password_hash

    snapshot = await db.scalar(
        select(PasswordReset).where(PasswordReset.token_hash == digest(data.token))
    )
    if not snapshot:
        raise HTTPException(400, "Ссылка истекла или уже использована")
    user = await db.scalar(select(User).where(User.id == snapshot.user_id).with_for_update())
    reset = await db.scalar(
        select(PasswordReset)
        .where(PasswordReset.id == snapshot.id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if (
        not user
        or not user.is_active
        or user.is_deleted
        or reset.consumed
        or reset.expires_at <= datetime.now(UTC)
    ):
        raise HTTPException(400, "Ссылка истекла или уже использована")
    user.hashed_password = password_hash.hash(data.password)
    await db.execute(
        update(PasswordReset).where(PasswordReset.user_id == user.id).values(consumed=True)
    )
    await db.execute(update(AuthSession).where(AuthSession.user_id == user.id).values(revoked=True))
    from app.services.audit import record

    record(db, user, "password.reset", user.id)
    await db.commit()
