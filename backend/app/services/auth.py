import hmac
from datetime import UTC, datetime, timedelta
from uuid import UUID

import jwt
from fastapi import HTTPException, Request, Response
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.models import (
    AuthSession,
    AvailableModel,
    Credential,
    EmployeeModelAccess,
    Invitation,
    Organization,
    User,
)
from app.schemas.contracts import AuthOut, UserOut
from app.security.crypto import (
    access_token,
    decode,
    digest,
    encrypt,
    password_hash,
    random_token,
    token,
)

# Precomputed dummy hash equalizes missing-user password verification.
DUMMY_HASH = password_hash.hash(random_token())


def check_origin(request: Request):
    if request.headers.get("origin") != get_settings().frontend_origin:
        raise HTTPException(403, "Недопустимый Origin")


def cookies(response: Response, refresh: str, csrf: str):
    secure = get_settings().environment == "production"
    response.set_cookie(
        "refresh_token",
        refresh,
        httponly=True,
        secure=secure,
        samesite="strict",
        path="/api/v1/auth",
        max_age=get_settings().refresh_days * 86400,
    )
    response.set_cookie(
        "csrf_token",
        csrf,
        httponly=False,
        secure=secure,
        samesite="strict",
        path="/",
        max_age=get_settings().refresh_days * 86400,
    )


async def issue_session(db: AsyncSession, user: User, response: Response) -> AuthOut:
    expires = datetime.now(UTC) + timedelta(days=get_settings().refresh_days)
    csrf = random_token()
    session = AuthSession(
        user_id=user.id,
        refresh_hash=digest(random_token()),
        csrf_hash=digest(csrf),
        expires_at=expires,
    )
    db.add(session)
    await db.flush()
    refresh = token(user.id, session.id, "refresh", expires, random_token())
    session.refresh_hash = digest(refresh)
    await db.commit()
    cookies(response, refresh, csrf)
    return AuthOut(
        access_token=access_token(user.id, session.id), user=UserOut.model_validate(user)
    )


async def register(db: AsyncSession, data, response: Response):
    from app.services.organizations import unique_slug

    if await db.scalar(select(User.id).where(User.email == data.email)):
        raise HTTPException(
            409, {"field": "email", "message": "Этот email уже зарегистрирован. Войдите в аккаунт."}
        )
    if data.slug and await db.scalar(select(Organization.id).where(Organization.slug == data.slug)):
        raise HTTPException(
            409,
            {"field": "slug", "message": "Эта ссылка уже занята. Измените короткое имя компании."},
        )
    org = Organization(
        name=data.organization_name,
        slug=data.slug or await unique_slug(db, data.organization_name),
        timezone=data.timezone,
        country_code=data.country_code,
        region_code=data.region_code,
        region_name=data.region_name,
        city=data.city,
    )
    db.add(org)
    await db.flush()
    user = User(
        organization_id=org.id,
        email=data.email,
        full_name=data.full_name,
        role="admin",
        hashed_password=password_hash.hash(data.password),
        monthly_token_limit=1000000,
    )
    credential = Credential(
        organization_id=org.id, provider="mock", encrypted_api_key=encrypt(""), is_active=True
    )
    db.add_all([user, credential])
    await db.flush()
    for identifier, name in [
        ("mock-standard", "Demo · Standard"),
        ("mock-creative", "Demo · Creative"),
    ]:
        model = AvailableModel(
            organization_id=org.id,
            provider_credential_id=credential.id,
            model_identifier=identifier,
            display_name=name,
            supports_temperature=True,
            input_price=0,
            output_price=0,
        )
        db.add(model)
        await db.flush()
        db.add(EmployeeModelAccess(user_id=user.id, model_id=model.id))
    from app.services.templates import seed

    seed(db, org.id)
    return await issue_session(db, user, response)


async def login(db: AsyncSession, data, response: Response):
    user = await db.scalar(select(User).where(User.email == data.email))
    valid = password_hash.verify(
        data.password, user.hashed_password if user and user.hashed_password else DUMMY_HASH
    )
    if not valid or not user or not user.is_active or user.is_deleted or not user.hashed_password:
        raise HTTPException(401, "Неверный email или пароль")
    if data.company_slug:
        org = await db.get(Organization, user.organization_id)
        if org.slug != data.company_slug:
            raise HTTPException(401, "Этот аккаунт не принадлежит выбранной компании")
    return await issue_session(db, user, response)


async def refresh_session(db: AsyncSession, request: Request):
    check_origin(request)
    value = request.cookies.get("refresh_token", "")
    try:
        payload = decode(value, "refresh")
        session = await db.scalar(
            select(AuthSession).where(AuthSession.id == UUID(payload["sid"])).with_for_update()
        )
        if (
            not session
            or session.revoked
            or session.expires_at <= datetime.now(UTC)
            or str(session.user_id) != payload["sub"]
        ):
            raise ValueError()
        csrf = request.headers.get("x-csrf-token", "")
        if not csrf or not hmac.compare_digest(digest(csrf), session.csrf_hash):
            raise HTTPException(403, "Недопустимый CSRF token")
        if not hmac.compare_digest(digest(value), session.refresh_hash):
            session.revoked = True
            await db.commit()
            raise ValueError()
        user = await db.get(User, session.user_id)
        if not user or not user.is_active or user.is_deleted or not user.hashed_password:
            raise ValueError()
        return session, user
    except (jwt.InvalidTokenError, KeyError, ValueError) as exc:
        raise HTTPException(401, "Сессия истекла") from exc


async def refresh(db: AsyncSession, request: Request, response: Response):
    session, user = await refresh_session(db, request)
    refresh_value = token(user.id, session.id, "refresh", session.expires_at, random_token())
    csrf = random_token()
    session.refresh_hash = digest(refresh_value)
    session.csrf_hash = digest(csrf)
    await db.commit()
    cookies(response, refresh_value, csrf)
    return AuthOut(
        access_token=access_token(user.id, session.id), user=UserOut.model_validate(user)
    )


async def logout(db: AsyncSession, request: Request, response: Response):
    session, _ = await refresh_session(db, request)
    session.revoked = True
    await db.commit()
    response.delete_cookie("refresh_token", path="/api/v1/auth")
    response.delete_cookie("csrf_token", path="/")


async def accept_invite(db: AsyncSession, data, response: Response):
    invite = await db.scalar(
        select(Invitation).where(Invitation.token_hash == digest(data.token)).with_for_update()
    )
    if not invite or invite.consumed or invite.expires_at <= datetime.now(UTC):
        raise HTTPException(400, "Приглашение истекло или использовано")
    user = await db.get(User, invite.user_id)
    if not user or not user.is_active or user.is_deleted:
        raise HTTPException(403, "Аккаунт отключён")
    user.hashed_password = password_hash.hash(data.password)
    invite.consumed = True
    return await issue_session(db, user, response)


async def change_password(db: AsyncSession, user: User, data):
    if not password_hash.verify(data.current_password, user.hashed_password):
        raise HTTPException(400, "Неверный текущий пароль")
    user.hashed_password = password_hash.hash(data.password)
    from sqlalchemy import update

    await db.execute(update(AuthSession).where(AuthSession.user_id == user.id).values(revoked=True))
    await db.commit()
