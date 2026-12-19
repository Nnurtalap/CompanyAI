from datetime import UTC, datetime, timedelta

from sqlalchemy import Date, String, case, cast, func, select

from app.models import AvailableModel, Credential, Department, Organization, Usage, User
from app.schemas.contracts import AnalyticsOverview, AnalyticsRow, UsageOut
from app.services.quotas import period_bounds


async def overview(db, actor, period=30):
    org = await db.get(Organization, actor.organization_id)
    now = datetime.now(UTC)
    month, _ = period_bounds(org.timezone, now)
    from zoneinfo import ZoneInfo

    day = (
        now.astimezone(ZoneInfo(org.timezone))
        .replace(hour=0, minute=0, second=0, microsecond=0)
        .astimezone(UTC)
    )
    start = day - timedelta(days=period - 1)
    employees, active = (
        await db.execute(
            select(func.count(), func.count().filter(User.is_active.is_(True))).where(
                User.organization_id == actor.organization_id, User.is_deleted.is_(False)
            )
        )
    ).one()
    requests, tokens, today, month_tokens, cost, priced = (
        await db.execute(
            select(
                func.count(),
                func.coalesce(func.sum(Usage.total_tokens), 0),
                func.coalesce(
                    func.sum(case((Usage.created_at >= day, Usage.total_tokens), else_=0)), 0
                ),
                func.coalesce(
                    func.sum(case((Usage.created_at >= month, Usage.total_tokens), else_=0)), 0
                ),
                func.sum(Usage.estimated_cost),
                func.count(Usage.estimated_cost),
            ).where(Usage.organization_id == actor.organization_id, Usage.dispatched.is_(True))
        )
    ).one()
    date_expr = cast(func.timezone(org.timezone, Usage.created_at), Date)
    days = (
        (
            await db.execute(
                select(
                    date_expr.label("date"),
                    func.sum(Usage.total_tokens).label("tokens"),
                    func.count().label("requests"),
                )
                .where(
                    Usage.organization_id == actor.organization_id,
                    Usage.created_at >= start,
                    Usage.dispatched.is_(True),
                )
                .group_by(date_expr)
                .order_by(date_expr)
            )
        )
        .mappings()
        .all()
    )
    available = await db.scalar(
        select(func.count())
        .select_from(AvailableModel)
        .join(Credential, Credential.id == AvailableModel.provider_credential_id)
        .where(
            AvailableModel.organization_id == actor.organization_id,
            AvailableModel.is_enabled.is_(True),
            Credential.is_active.is_(True),
        )
    )
    indexed = {str(r["date"]): r for r in days}
    first_date = start.astimezone(ZoneInfo(org.timezone)).date()
    filled = [
        {
            "date": str(first_date + timedelta(days=i)),
            "tokens": indexed.get(str(first_date + timedelta(days=i)), {}).get("tokens", 0),
            "requests": indexed.get(str(first_date + timedelta(days=i)), {}).get("requests", 0),
        }
        for i in range(period)
    ]
    return AnalyticsOverview(
        available_models=available,
        period_tokens=sum(r["tokens"] for r in filled),
        period_requests=sum(r["requests"] for r in filled),
        employees=employees,
        active_employees=active,
        requests=requests,
        tokens=tokens,
        today_tokens=today,
        month_tokens=month_tokens,
        estimated_cost=cost if priced == requests and requests else None,
        days=filled,
    )


async def grouped(db, actor, by, period=None):
    if by == "employees":
        label, identity = User.full_name, Usage.user_id
        q = select(
            identity,
            label,
            func.count(),
            func.sum(Usage.input_tokens),
            func.sum(Usage.output_tokens),
            func.sum(Usage.total_tokens),
            func.sum(Usage.estimated_cost),
            func.count(Usage.estimated_cost),
        ).join(User, User.id == Usage.user_id)
    elif by == "departments":
        label, identity = (
            func.coalesce(Department.name, "Без отдела"),
            func.coalesce(cast(Usage.department_id, String), "none"),
        )
        q = select(
            identity,
            label,
            func.count(),
            func.sum(Usage.input_tokens),
            func.sum(Usage.output_tokens),
            func.sum(Usage.total_tokens),
            func.sum(Usage.estimated_cost),
            func.count(Usage.estimated_cost),
        ).outerjoin(Department, Department.id == Usage.department_id)
    else:
        label, identity = Usage.model_label, Usage.model_label
        q = select(
            identity,
            label,
            func.count(),
            func.sum(Usage.input_tokens),
            func.sum(Usage.output_tokens),
            func.sum(Usage.total_tokens),
            func.sum(Usage.estimated_cost),
            func.count(Usage.estimated_cost),
        )
    if period is not None:
        org = await db.get(Organization, actor.organization_id)
        from zoneinfo import ZoneInfo

        start = (
            datetime.now(ZoneInfo(org.timezone)).replace(hour=0, minute=0, second=0, microsecond=0)
            - timedelta(days=period - 1)
        ).astimezone(UTC)
        q = q.where(Usage.created_at >= start)
    rows = (
        await db.execute(
            q.where(Usage.organization_id == actor.organization_id, Usage.dispatched.is_(True))
            .group_by(identity, label)
            .order_by(func.sum(Usage.total_tokens).desc())
        )
    ).all()
    return [
        AnalyticsRow(
            id=str(r[0]),
            label=r[1],
            requests=r[2],
            input_tokens=r[3],
            output_tokens=r[4],
            total_tokens=r[5],
            estimated_cost=r[6] if r[7] == r[2] else None,
        )
        for r in rows
    ]


async def personal_usage(db, user, page, page_size):
    rows = (
        await db.scalars(
            select(Usage)
            .where(Usage.organization_id == user.organization_id, Usage.user_id == user.id)
            .order_by(Usage.created_at.desc())
            .offset((page - 1) * page_size)
            .limit(page_size)
        )
    ).all()
    return [UsageOut.model_validate(r) for r in rows]


async def model_report(db, actor, period, demo):
    """Only finished, dispatched requests. Historical prices come from Usage."""
    from zoneinfo import ZoneInfo

    from app.schemas.contracts import ModelReport

    org = await db.get(Organization, actor.organization_id)
    today = datetime.now(ZoneInfo(org.timezone)).replace(hour=0, minute=0, second=0, microsecond=0)
    first = today - timedelta(days=period - 1)
    last = today + timedelta(days=1)
    success = Usage.status == "completed"

    def percentile(fraction):
        return func.percentile_disc(fraction).within_group(Usage.duration_ms).filter(success)

    is_mock = Usage.model_label.startswith("mock/")
    statement = (
        select(
            Usage.model_label.label("model"),
            func.count().label("requests"),
            func.count().filter(success).label("completed"),
            func.count().filter(Usage.status.in_(["failed", "interrupted"])).label("errors"),
            func.count().filter(Usage.status == "cancelled").label("cancelled"),
            func.sum(Usage.total_tokens).label("tokens"),
            percentile(0.50).label("p50_ms"),
            percentile(0.95).label("p95_ms"),
            func.count().filter(Usage.is_estimated).label("estimated_tokens_requests"),
            func.count().filter(Usage.estimated_cost.is_(None)).label("missing_prices"),
            func.coalesce(func.sum(Usage.estimated_cost), 0).label("priced_cost"),
        )
        .where(
            Usage.organization_id == actor.organization_id,
            Usage.dispatched,
            Usage.status != "pending",
            Usage.created_at >= first.astimezone(UTC),
            Usage.created_at < last.astimezone(UTC),
            is_mock if demo else ~is_mock,
        )
        .group_by(Usage.model_label)
        .order_by(func.count().desc(), Usage.model_label)
    )
    rows = (await db.execute(statement)).mappings().all()
    return ModelReport(
        organization=org.name,
        timezone=org.timezone,
        first_day=first.date().isoformat(),
        last_day=today.date().isoformat(),
        rows=rows,
    )
