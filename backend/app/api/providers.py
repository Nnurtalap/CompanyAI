from datetime import UTC, datetime
from uuid import UUID

import httpx
from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.db import get_db
from app.dependencies import admin_user, current_user, user_rate_limit
from app.llm.base import ProviderError
from app.llm.providers import make_provider
from app.models import AvailableModel, Credential, User
from app.repositories.resources import tenant_resource
from app.schemas.contracts import (
    ModelInput,
    ModelOut,
    ModelPatch,
    ProviderCreate,
    ProviderOut,
    ProviderPatch,
    ProviderTestOut,
)
from app.services import management as service
from app.services.audit import record
from app.services.catalog import capability

router = APIRouter(tags=["Providers & models"])


@router.get("/providers", response_model=list[ProviderOut])
async def list_providers(user: User = Depends(admin_user), db: AsyncSession = Depends(get_db)):
    return await service.list_providers(db, user)


@router.post(
    "/providers",
    response_model=ProviderOut,
    status_code=201,
    dependencies=[Depends(user_rate_limit)],
)
async def create(
    data: ProviderCreate, user: User = Depends(admin_user), db: AsyncSession = Depends(get_db)
):
    return service.provider_view(await service.create_provider(db, user, data))


@router.patch("/providers/{credential_id}", response_model=ProviderOut)
async def patch(
    credential_id: UUID,
    data: ProviderPatch,
    user: User = Depends(admin_user),
    db: AsyncSession = Depends(get_db),
):
    return service.provider_view(await service.patch_provider(db, user, credential_id, data))


@router.delete("/providers/{credential_id}", status_code=204)
async def remove(
    credential_id: UUID, user: User = Depends(admin_user), db: AsyncSession = Depends(get_db)
):
    # Preserve historical pricing/model labels. Disabled credentials cannot generate.
    await service.patch_provider(db, user, credential_id, ProviderPatch(is_active=False))


@router.post(
    "/providers/{credential_id}/test",
    response_model=ProviderTestOut,
    dependencies=[Depends(user_rate_limit)],
)
async def test(
    credential_id: UUID, user: User = Depends(admin_user), db: AsyncSession = Depends(get_db)
):
    credential = await tenant_resource(db, Credential, credential_id, user.organization_id)
    credential.last_checked_at = datetime.now(UTC)
    try:
        models = await make_provider(credential).get_available_models()
    except (ProviderError, httpx.HTTPError) as exc:
        credential.check_ok = False
        credential.check_message = (
            exc.message
            if isinstance(exc, ProviderError)
            else "Не удалось подключиться к провайдеру"
        )
        await db.commit()
        raise
    credential.check_ok, credential.check_message = (
        True,
        "Каталог загружен. Проверка не выполняет генерацию.",
    )
    await db.commit()
    return ProviderTestOut(
        valid=True,
        available_models=models,
        catalog=[capability(credential.provider, m) for m in models],
    )


@router.post("/providers/{credential_id}/models", status_code=204)
async def add_models(
    credential_id: UUID,
    data: list[ModelInput],
    grant_self: bool = False,
    user: User = Depends(admin_user),
    db: AsyncSession = Depends(get_db),
):
    from fastapi import HTTPException

    if len(data) > 50:
        raise HTTPException(422, "Не больше 50 моделей")
    credential = await tenant_resource(db, Credential, credential_id, user.organization_id)
    record(
        db, user, "model.add", credential.id, {"identifiers": [m.model_identifier for m in data]}
    )
    await service.add_models(db, credential, data, grant_to=user if grant_self else None)


@router.get("/models", response_model=list[ModelOut])
async def models(user: User = Depends(admin_user), db: AsyncSession = Depends(get_db)):
    return await service.list_models(db, user, False)


@router.get("/models/available", response_model=list[ModelOut])
async def available(user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    return await service.list_models(db, user, True)


@router.patch("/models/{model_id}", response_model=ModelOut)
async def model_patch(
    model_id: UUID,
    data: ModelPatch,
    user: User = Depends(admin_user),
    db: AsyncSession = Depends(get_db),
):
    model = await tenant_resource(
        db,
        AvailableModel,
        model_id,
        user.organization_id,
        (selectinload(AvailableModel.credential),),
    )
    for key, value in data.model_dump(exclude_unset=True).items():
        if value is not None or key in {"input_price", "output_price"}:
            setattr(model, key, value)
    record(db, user, "model.update", model.id, {"fields": list(data.model_fields_set)})
    await db.commit()
    return service.model_view(model)
