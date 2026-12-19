from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.db import get_db
from app.dependencies import admin_user, current_user
from app.models import User
from app.schemas.contracts import AnalyticsOverview, AnalyticsRow, ModelReport, UsageOut
from app.services import analytics as service

router = APIRouter(tags=["Analytics"])


@router.get("/analytics/overview", response_model=AnalyticsOverview)
async def overview(
    period: int = Query(30, ge=7, le=90),
    user: User = Depends(admin_user),
    db: AsyncSession = Depends(get_db),
):
    return await service.overview(db, user, period)


@router.get("/analytics/employees", response_model=list[AnalyticsRow])
async def employees(
    period: int = Query(30, ge=7, le=90),
    user: User = Depends(admin_user),
    db: AsyncSession = Depends(get_db),
):
    return await service.grouped(db, user, "employees", period)


@router.get("/analytics/models", response_model=list[AnalyticsRow])
async def models(
    period: int = Query(30, ge=7, le=90),
    user: User = Depends(admin_user),
    db: AsyncSession = Depends(get_db),
):
    return await service.grouped(db, user, "models", period)


@router.get("/usage/me", response_model=list[UsageOut])
async def personal(
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
    user: User = Depends(current_user),
    db: AsyncSession = Depends(get_db),
):
    return await service.personal_usage(db, user, page, page_size)


@router.get("/analytics/departments", response_model=list[AnalyticsRow])
async def departments(
    period: int = Query(30, ge=7, le=90),
    user: User = Depends(admin_user),
    db: AsyncSession = Depends(get_db),
):
    return await service.grouped(db, user, "departments", period)


@router.get("/analytics/quality")
async def quality(
    period: int = Query(30, ge=7, le=90),
    user: User = Depends(admin_user),
    db: AsyncSession = Depends(get_db),
):
    from datetime import UTC, datetime, timedelta
    from zoneinfo import ZoneInfo

    from sqlalchemy import func, select

    from app.models import Organization, Usage

    org = await db.get(Organization, user.organization_id)
    end = (
        datetime.now(ZoneInfo(org.timezone)).replace(hour=0, minute=0, second=0, microsecond=0)
        + timedelta(days=1)
    ).astimezone(UTC)
    start = end - timedelta(days=period)

    async def metrics(a, b):
        r = (
            await db.execute(
                select(
                    func.count(),
                    func.coalesce(func.sum(Usage.total_tokens), 0),
                    func.count().filter(Usage.status.in_(["failed", "interrupted"])),
                    func.count().filter(Usage.status == "cancelled"),
                    func.avg(Usage.duration_ms).filter(Usage.status == "completed"),
                    func.sum(Usage.estimated_cost),
                    func.count(Usage.estimated_cost),
                ).where(
                    Usage.organization_id == org.id,
                    Usage.dispatched,
                    Usage.created_at >= a,
                    Usage.created_at < b,
                )
            )
        ).one()
        return {
            "requests": r[0],
            "tokens": r[1],
            "errors": r[2],
            "cancelled": r[3],
            "average_ms": round(r[4]) if r[4] is not None else None,
            "cost": r[5] if r[6] == r[0] and r[0] else 0 if not r[0] else None,
        }

    return {
        "current": await metrics(start, end),
        "previous": await metrics(start - timedelta(days=period), start),
        "period_start": start,
        "period_end": end,
        "timezone": org.timezone,
    }


@router.get("/analytics/export")
async def export(
    period: int = Query(30, ge=7, le=90),
    group: str = Query("employees", pattern="^(employees|models|departments)$"),
    user: User = Depends(admin_user),
    db: AsyncSession = Depends(get_db),
):
    import csv
    import io

    from fastapi.responses import Response

    rows = await service.grouped(db, user, group, period)
    output = io.StringIO()
    writer = csv.writer(output, delimiter=";")
    writer.writerow(
        ["Название", "Запросы", "Входящие токены", "Ответы", "Всего токенов", "Оценка USD"]
    )
    for r in rows:
        label = "'" + r.label if r.label[:1] in {"=", "+", "-", "@", "\t", "\r", "\n"} else r.label
        writer.writerow(
            [
                label,
                r.requests,
                r.input_tokens,
                r.output_tokens,
                r.total_tokens,
                r.estimated_cost if r.estimated_cost is not None else "Неизвестно",
            ]
        )
    return Response(
        content=("\ufeff" + output.getvalue()).encode("utf-8"),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="companyai-{group}-{period}d.csv"'},
    )


@router.get("/analytics/model-report", response_model=ModelReport)
async def model_report(
    period: int = Query(30, ge=7, le=90),
    demo: bool = False,
    user: User = Depends(admin_user),
    db: AsyncSession = Depends(get_db),
):
    return await service.model_report(db, user, period, demo)
