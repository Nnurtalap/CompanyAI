import pycountry
from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.db import get_db
from app.dependencies import admin_user, current_user, rate_limit
from app.models import Organization, User
from app.schemas.contracts import OrganizationOut, OrganizationPatch
from app.services import organizations as service

router = APIRouter(prefix="/organizations", tags=["Organizations"])


@router.get("/countries")
async def countries():
    return [{"code": c.alpha_2, "name": c.name} for c in pycountry.countries]


@router.get("/regions")
async def regions(country: str = Query("KZ", min_length=2, max_length=2)):
    return (
        [{"code": code, "name": name} for code, name in service.KZ_REGIONS.items()]
        if country == "KZ"
        else []
    )


@router.get("/link", dependencies=[Depends(rate_limit)])
async def company_link(
    name: str = Query("", max_length=120),
    slug: str | None = Query(None, max_length=80),
    db: AsyncSession = Depends(get_db),
):
    return await service.link_preview(db, name, slug)


@router.get("/public/{slug}")
async def public(slug: str, db: AsyncSession = Depends(get_db)):
    return await service.public_company(db, slug)


@router.get("/me", response_model=OrganizationOut)
async def get(user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    return await db.get(Organization, user.organization_id)


@router.patch("/me", response_model=OrganizationOut)
async def patch(
    data: OrganizationPatch, user: User = Depends(admin_user), db: AsyncSession = Depends(get_db)
):
    return await service.patch_company(db, user, data)
