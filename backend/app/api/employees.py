from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.db import get_db
from app.dependencies import admin_user, current_user, user_rate_limit
from app.models import User
from app.schemas.contracts import (
    AccessPatch,
    EmployeeCreate,
    EmployeeOut,
    EmployeePage,
    EmployeePatch,
    InviteOut,
    QuotaOut,
    QuotaPatch,
    StatusPatch,
    UserOut,
)
from app.services import management as service
from app.services.quotas import quota_view

router = APIRouter(tags=["Employees & quotas"])


@router.get("/employees", response_model=EmployeePage)
async def list_employees(
    search: str = Query("", max_length=120),
    role: Literal["admin", "employee"] | None = None,
    active: bool | None = None,
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
    user: User = Depends(admin_user),
    db: AsyncSession = Depends(get_db),
):
    return await service.list_employees(db, user, search, role, active, page, page_size)


@router.post(
    "/employees", response_model=InviteOut, status_code=201, dependencies=[Depends(user_rate_limit)]
)
async def create(
    data: EmployeeCreate, user: User = Depends(admin_user), db: AsyncSession = Depends(get_db)
):
    return await service.create_employee(db, user, data)


@router.get("/employees/{employee_id}", response_model=EmployeeOut)
async def get(
    employee_id: UUID, user: User = Depends(admin_user), db: AsyncSession = Depends(get_db)
):
    result = await service.employee_view(db, await service.employee(db, user, employee_id))
    await db.commit()
    return result


@router.patch("/employees/{employee_id}", response_model=UserOut)
async def patch(
    employee_id: UUID,
    data: EmployeePatch,
    user: User = Depends(admin_user),
    db: AsyncSession = Depends(get_db),
):
    return await service.patch_employee(db, user, employee_id, data)


@router.patch("/employees/{employee_id}/status", response_model=UserOut)
async def status(
    employee_id: UUID,
    data: StatusPatch,
    user: User = Depends(admin_user),
    db: AsyncSession = Depends(get_db),
):
    return await service.employee_status(db, user, employee_id, data.is_active)


@router.delete("/employees/{employee_id}", status_code=204)
async def delete(
    employee_id: UUID, user: User = Depends(admin_user), db: AsyncSession = Depends(get_db)
):
    await service.employee_status(db, user, employee_id, False, remove=True)
    return Response(status_code=204)


@router.post(
    "/employees/{employee_id}/invitation",
    response_model=InviteOut,
    dependencies=[Depends(user_rate_limit)],
)
async def reissue(
    employee_id: UUID, user: User = Depends(admin_user), db: AsyncSession = Depends(get_db)
):
    target = await service.employee(db, user, employee_id, lock=True)
    from fastapi import HTTPException

    if target.hashed_password:
        raise HTTPException(409, "Пароль уже установлен")
    from app.services.audit import record

    record(db, user, "employee.invitation", target.id)
    return await service.invite(db, target)


@router.patch("/employees/{employee_id}/model-access", status_code=204)
async def access(
    employee_id: UUID,
    data: AccessPatch,
    user: User = Depends(admin_user),
    db: AsyncSession = Depends(get_db),
):
    await service.set_access(db, user, employee_id, data.model_ids)


@router.get("/quotas/me", response_model=QuotaOut)
async def own(user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    return await quota_view(db, user)


@router.get("/employees/{employee_id}/quota", response_model=QuotaOut)
async def quota(
    employee_id: UUID, user: User = Depends(admin_user), db: AsyncSession = Depends(get_db)
):
    return await quota_view(db, await service.employee(db, user, employee_id))


@router.put("/employees/{employee_id}/quota", response_model=QuotaOut)
async def change_quota(
    employee_id: UUID,
    data: QuotaPatch,
    user: User = Depends(admin_user),
    db: AsyncSession = Depends(get_db),
):
    target = await service.set_quota(db, user, employee_id, data.monthly_token_limit)
    return await quota_view(db, target)
