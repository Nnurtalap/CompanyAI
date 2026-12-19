from datetime import UTC, datetime, timedelta

from fastapi import HTTPException
from sqlalchemy import delete, func, or_, select, update
from sqlalchemy.orm import selectinload

from app.config import get_settings
from app.llm.providers import make_provider, validate_base
from app.models import (
    AuthSession,
    AvailableModel,
    Credential,
    DepartmentModelAccess,
    EmployeeModelAccess,
    Invitation,
    Organization,
    QuotaPeriod,
    User,
)
from app.repositories.resources import tenant_resource
from app.schemas.contracts import (
    EmployeeOut,
    EmployeePage,
    InviteOut,
    ModelOut,
    ProviderOut,
    UserOut,
)
from app.security.crypto import digest, encrypt, random_token
from app.services.audit import record
from app.services.catalog import capability
from app.services.quotas import get_period


async def employee(db, user, employee_id, lock=False):
    q = (
        select(User)
        .where(
            User.id == employee_id,
            User.organization_id == user.organization_id,
            User.is_deleted.is_(False),
        )
        .options(selectinload(User.model_access))
    )
    if lock:
        q = q.with_for_update().execution_options(populate_existing=True)
    result = await db.scalar(q)
    if not result:
        raise HTTPException(404, "Сотрудник не найден")
    return result


async def verify_model_ids(db, organization_id, model_ids, retained_ids=()):
    ids = set(model_ids)
    if not ids:
        return
    rows = (
        await db.execute(
            select(
                AvailableModel.id,
                AvailableModel.display_name,
                AvailableModel.is_enabled,
                Credential.is_active,
            )
            .join(Credential)
            .where(
                AvailableModel.id.in_(ids),
                AvailableModel.organization_id == organization_id,
                Credential.organization_id == organization_id,
            )
        )
    ).all()
    if ids != {row.id for row in rows}:
        raise HTTPException(403, "Одна или несколько моделей не принадлежат вашей организации")
    # Retaining a grant does not enable generation: chat checks both flags on every request.
    for row in rows:
        if row.id not in set(retained_ids):
            model = await db.get(AvailableModel, row.id)
            credential = await db.get(Credential, model.provider_credential_id)
            if not capability(credential.provider, model.model_identifier)["chat_compatible"]:
                raise HTTPException(
                    422, "Модель не совместима с текстовым чатом: " + row.display_name
                )
    unavailable = [
        row.display_name
        for row in rows
        if row.id not in set(retained_ids) and (not row.is_enabled or not row.is_active)
    ]
    if unavailable:
        raise HTTPException(
            409,
            "Нельзя назначить отключённые модели: "
            + ", ".join(unavailable)
            + ". Включите модель и её API-подключение или снимите отметку.",
        )


async def employee_view(db, user):
    period, _ = await get_period(db, user)
    invitation = await db.scalar(select(Invitation).where(Invitation.user_id == user.id))
    return EmployeeOut(
        **UserOut.model_validate(user).model_dump(),
        model_ids=[a.model_id for a in user.model_access],
        used_tokens=period.used_tokens,
        status="blocked" if not user.is_active else "active" if user.hashed_password else "invited",
        invitation_expires_at=invitation.expires_at
        if invitation and not invitation.consumed
        else None,
    )


async def list_employees(db, actor, search, role, active, page, page_size):
    filters = [User.organization_id == actor.organization_id, User.is_deleted.is_(False)]
    if search:
        filters.append(User.full_name.ilike(f"%{search}%") | User.email.ilike(f"%{search}%"))
    if role:
        filters.append(User.role == role)
    if active is not None:
        filters.append(User.is_active == active)
    total = await db.scalar(select(func.count()).select_from(User).where(*filters))
    users = (
        await db.scalars(
            select(User)
            .where(*filters)
            .options(selectinload(User.model_access))
            .order_by(User.created_at.desc(), User.id)
            .offset((page - 1) * page_size)
            .limit(page_size)
        )
    ).all()
    items = [await employee_view(db, u) for u in users]
    await db.commit()
    return EmployeePage(items=items, total=total, page=page, page_size=page_size)


async def invite(db, user):
    previous = await db.scalar(select(Invitation).where(Invitation.user_id == user.id))
    if previous:
        await db.delete(previous)
        await db.flush()
    value = random_token()
    invitation = Invitation(
        user_id=user.id, token_hash=digest(value), expires_at=datetime.now(UTC) + timedelta(days=2)
    )
    db.add(invitation)
    await db.commit()
    # Fragment keeps the one-time secret out of HTTP server/referrer logs.
    from app.services.mail import send_mail

    url = f"{get_settings().frontend_origin}/accept-invite#token={value}"
    sent, message = await send_mail(
        user.email,
        "Приглашение в CompanyAI",
        f"Вас пригласили в CompanyAI. Установите пароль по ссылке (48 часов):\n{url}",
    )
    return InviteOut(
        employee=UserOut.model_validate(user),
        invitation_url=url,
        expires_at=invitation.expires_at,
        email_sent=sent,
        email_message=message,
    )


async def create_employee(db, actor, data):
    await verify_model_ids(db, actor.organization_id, data.model_ids)
    user = User(
        organization_id=actor.organization_id,
        email=str(data.email).lower(),
        full_name=data.full_name,
        role=data.role,
        monthly_token_limit=data.monthly_token_limit,
    )
    db.add(user)
    await db.flush()
    record(db, actor, "employee.create", user.id)
    db.add_all([EmployeeModelAccess(user_id=user.id, model_id=m) for m in set(data.model_ids)])
    return await invite(db, user)


async def guard_last_admin(db, actor, employee_id):
    # All administrative changes serialize on the organization before user locks.
    await db.scalar(
        select(Organization).where(Organization.id == actor.organization_id).with_for_update()
    )
    target = await employee(db, actor, employee_id, lock=True)
    if target.role == "admin" and target.is_active:
        count = await db.scalar(
            select(func.count())
            .select_from(User)
            .where(
                User.organization_id == actor.organization_id,
                User.role == "admin",
                User.is_active.is_(True),
                User.is_deleted.is_(False),
            )
        )
        if count <= 1:
            raise HTTPException(409, "В организации должен остаться активный администратор")
    return target


async def patch_employee(db, actor, employee_id, data):
    target = (
        await guard_last_admin(db, actor, employee_id)
        if data.role == "employee"
        else await employee(db, actor, employee_id, lock=True)
    )
    if "department_id" in data.model_fields_set and data.department_id:
        from app.models import Department

        await tenant_resource(db, Department, data.department_id, actor.organization_id)
    for key, value in data.model_dump(exclude_unset=True).items():
        if value is None and key != "department_id":
            continue
        setattr(target, key, value)
    record(db, actor, "employee.update", target.id)
    await db.commit()
    return UserOut.model_validate(target)


async def employee_status(db, actor, employee_id, active, remove=False):
    target = (
        await employee(db, actor, employee_id, lock=True)
        if active
        else await guard_last_admin(db, actor, employee_id)
    )
    target.is_active = active
    if remove:
        target.is_deleted = True
    if not active:
        await db.execute(
            update(AuthSession).where(AuthSession.user_id == target.id).values(revoked=True)
        )
    record(
        db,
        actor,
        "employee.delete" if remove else "employee.status",
        target.id,
        {"is_active": active},
    )
    await db.commit()
    return UserOut.model_validate(target)


async def set_access(db, actor, employee_id, model_ids):
    target = await employee(db, actor, employee_id, lock=True)
    await verify_model_ids(
        db,
        actor.organization_id,
        model_ids,
        retained_ids=[access.model_id for access in target.model_access],
    )
    await db.execute(delete(EmployeeModelAccess).where(EmployeeModelAccess.user_id == target.id))
    db.add_all([EmployeeModelAccess(user_id=target.id, model_id=m) for m in set(model_ids)])
    record(
        db, actor, "employee.model_access", target.id, {"model_ids": [str(m) for m in model_ids]}
    )
    await db.commit()


async def set_quota(db, actor, employee_id, limit):
    target = await employee(db, actor, employee_id, lock=True)
    period, _ = await get_period(db, target)
    period = await db.scalar(
        select(QuotaPeriod).where(QuotaPeriod.id == period.id).with_for_update()
    )
    if limit < period.used_tokens + period.reserved_tokens:
        raise HTTPException(409, "Лимит не может быть меньше расхода и активных резервов")
    target.monthly_token_limit = limit
    record(db, actor, "employee.quota", target.id, {"monthly_token_limit": limit})
    await db.commit()
    return target


def model_view(model):
    info = capability(model.credential.provider, model.model_identifier)
    return ModelOut(
        chat_compatible=info["chat_compatible"],
        capability=info["capability"],
        capability_reason=info["reason"],
        id=model.id,
        provider_credential_id=model.provider_credential_id,
        model_identifier=model.model_identifier,
        display_name=model.display_name,
        is_enabled=model.is_enabled,
        provider_active=model.credential.is_active,
        supports_temperature=model.supports_temperature,
        input_price=model.input_price,
        output_price=model.output_price,
        provider=model.credential.provider,
    )


def provider_view(credential):
    return ProviderOut(
        last_checked_at=credential.last_checked_at,
        check_ok=credential.check_ok,
        check_message=credential.check_message,
        id=credential.id,
        provider=credential.provider,
        base_url=credential.base_url,
        is_active=credential.is_active,
        created_at=credential.created_at,
        models=[model_view(m) for m in credential.models],
    )


async def list_providers(db, actor):
    credentials = (
        await db.scalars(
            select(Credential)
            .where(Credential.organization_id == actor.organization_id)
            .options(selectinload(Credential.models).selectinload(AvailableModel.credential))
            .order_by(Credential.created_at)
        )
    ).all()
    return [provider_view(c) for c in credentials]


async def add_models(db, credential, models, *, grant_to=None):
    available = set(await make_provider(credential).get_available_models())
    if any(m.model_identifier not in available for m in models):
        raise HTTPException(400, "Модель отсутствует в каталоге провайдера")
    for m in models:
        if not capability(credential.provider, m.model_identifier)["chat_compatible"]:
            raise HTTPException(
                422, "Модель не совместима с текстовым чатом: " + m.model_identifier
            )
    existing = set(
        (
            await db.scalars(
                select(AvailableModel.model_identifier).where(
                    AvailableModel.provider_credential_id == credential.id
                )
            )
        ).all()
    )
    for m in models:
        if m.model_identifier not in existing:
            db.add(
                AvailableModel(
                    organization_id=credential.organization_id,
                    provider_credential_id=credential.id,
                    **m.model_dump(),
                )
            )
            existing.add(m.model_identifier)
    if grant_to and models:
        from sqlalchemy.dialects.postgresql import insert

        from app.services.budgets import lock_organization

        await lock_organization(db, grant_to.organization_id)
        await db.flush()
        model_ids = (
            await db.scalars(
                select(AvailableModel.id).where(
                    AvailableModel.organization_id == grant_to.organization_id,
                    AvailableModel.provider_credential_id == credential.id,
                    AvailableModel.model_identifier.in_([m.model_identifier for m in models]),
                    AvailableModel.is_enabled,
                )
            )
        ).all()
        if model_ids:
            await db.execute(
                insert(EmployeeModelAccess)
                .values([{"user_id": grant_to.id, "model_id": model_id} for model_id in model_ids])
                .on_conflict_do_nothing()
            )
            record(
                db,
                grant_to,
                "model.self_access",
                credential.id,
                {"models": [str(i) for i in model_ids]},
            )
    await db.commit()


async def create_provider(db, actor, data):
    if data.provider not in {"mock", "ollama"} and not data.api_key:
        raise HTTPException(422, "Требуется API-ключ")
    try:
        base = validate_base(data.provider, data.base_url)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    credential = Credential(
        organization_id=actor.organization_id,
        provider=data.provider,
        base_url=base,
        encrypted_api_key=encrypt(data.api_key),
    )
    db.add(credential)
    await db.flush()
    record(db, actor, "provider.create", credential.id, {"provider": credential.provider})
    if data.models:
        await add_models(db, credential, data.models)
    else:
        await db.commit()
    return await tenant_resource(
        db,
        Credential,
        credential.id,
        actor.organization_id,
        (selectinload(Credential.models).selectinload(AvailableModel.credential),),
    )


async def patch_provider(db, actor, credential_id, data):
    credential = await tenant_resource(db, Credential, credential_id, actor.organization_id)
    if data.api_key is not None:
        if credential.provider not in {"mock", "ollama"} and not data.api_key:
            raise HTTPException(422, "API-ключ не может быть пустым")
        credential.encrypted_api_key = encrypt(data.api_key)
        credential.last_checked_at, credential.check_ok, credential.check_message = None, None, None
    if data.is_active is not None:
        credential.is_active = data.is_active
    record(
        db,
        actor,
        "provider.update",
        credential.id,
        {"key_rotated": data.api_key is not None, "is_active": credential.is_active},
    )
    await db.commit()
    return await tenant_resource(
        db,
        Credential,
        credential_id,
        actor.organization_id,
        (selectinload(Credential.models).selectinload(AvailableModel.credential),),
    )


async def list_models(db, actor, available_only):
    query = (
        select(AvailableModel)
        .join(Credential)
        .where(
            AvailableModel.organization_id == actor.organization_id,
            Credential.organization_id == actor.organization_id,
        )
        .options(selectinload(AvailableModel.credential))
        .order_by(AvailableModel.display_name)
    )
    if available_only:
        query = query.where(
            or_(
                select(EmployeeModelAccess.user_id)
                .where(
                    EmployeeModelAccess.user_id == actor.id,
                    EmployeeModelAccess.model_id == AvailableModel.id,
                )
                .exists(),
                select(DepartmentModelAccess.department_id)
                .where(
                    DepartmentModelAccess.department_id == actor.department_id,
                    DepartmentModelAccess.model_id == AvailableModel.id,
                )
                .exists()
                if actor.department_id
                else False,
            ),
            AvailableModel.is_enabled.is_(True),
            Credential.is_active.is_(True),
        )
    result = [model_view(m) for m in (await db.scalars(query)).all()]
    return [m for m in result if m.chat_compatible] if available_only else result
