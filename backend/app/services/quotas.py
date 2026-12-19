from datetime import UTC, datetime
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo

from fastapi import HTTPException
from sqlalchemy import select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Organization, QuotaPeriod, Usage, User
from app.schemas.contracts import QuotaOut


# Timezone is immutable after registration to prevent resetting an in-progress quota.
def period_bounds(timezone: str, now: datetime | None = None) -> tuple[datetime, datetime]:
    local = (now or datetime.now(UTC)).astimezone(ZoneInfo(timezone))
    start = local.replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    end = (
        start.replace(year=start.year + 1, month=1)
        if start.month == 12
        else start.replace(month=start.month + 1)
    )
    return start.astimezone(UTC), end.astimezone(UTC)


async def get_period(db: AsyncSession, user: User) -> tuple[QuotaPeriod, str]:
    org = await db.get(Organization, user.organization_id)
    start, end = period_bounds(org.timezone)
    await db.execute(
        insert(QuotaPeriod)
        .values(
            id=uuid4(),
            user_id=user.id,
            period_start=start,
            period_end=end,
            used_tokens=0,
            reserved_tokens=0,
        )
        .on_conflict_do_nothing(index_elements=["user_id", "period_start"])
    )
    period = await db.scalar(
        select(QuotaPeriod).where(QuotaPeriod.user_id == user.id, QuotaPeriod.period_start == start)
    )
    return period, org.timezone


async def quota_view(db: AsyncSession, user: User) -> QuotaOut:
    period, timezone = await get_period(db, user)
    result = QuotaOut(
        monthly_token_limit=user.monthly_token_limit,
        used_tokens=period.used_tokens,
        reserved_tokens=period.reserved_tokens,
        remaining_tokens=max(
            0, user.monthly_token_limit - period.used_tokens - period.reserved_tokens
        ),
        period_start=period.period_start,
        period_end=period.period_end,
        timezone=timezone,
    )
    await db.commit()
    return result


async def reserve(db: AsyncSession, user: User, amount: int) -> UUID:
    # User is locked by chat preparation, including concurrent limit edits.
    period, _ = await get_period(db, user)
    result = await db.execute(
        update(QuotaPeriod)
        .where(
            QuotaPeriod.id == period.id,
            QuotaPeriod.used_tokens + QuotaPeriod.reserved_tokens + amount
            <= user.monthly_token_limit,
        )
        .values(reserved_tokens=QuotaPeriod.reserved_tokens + amount)
        .returning(QuotaPeriod.id)
    )
    period_id = result.scalar_one_or_none()
    if period_id is None:
        raise HTTPException(429, "Недостаточно месячной квоты для резервирования запроса")
    return period_id


async def settle(
    db: AsyncSession,
    usage_id: UUID,
    input_tokens: int,
    output_tokens: int,
    status: str,
    estimated: bool,
    content: str = "",
    duration_ms: int | None = None,
    replace_id: UUID | None = None,
) -> Usage:
    from app.models import Chat, Message
    from app.services.budgets import lock_organization, notify_thresholds

    snapshot = await db.get(Usage, usage_id)
    await lock_organization(db, snapshot.organization_id)
    usage = await db.scalar(
        select(Usage)
        .where(Usage.id == usage_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if usage.status != "pending":
        return usage
    usage.input_tokens, usage.output_tokens = max(0, input_tokens), max(0, output_tokens)
    usage.total_tokens = usage.input_tokens + usage.output_tokens
    usage.status, usage.is_estimated = status, estimated
    usage.duration_ms = duration_ms
    if usage.input_price_snapshot is not None and usage.output_price_snapshot is not None:
        usage.estimated_cost = (
            usage.input_tokens * usage.input_price_snapshot
            + usage.output_tokens * usage.output_price_snapshot
        ) / 1_000_000
    elif usage.total_tokens == 0:
        usage.estimated_cost = 0
    await db.execute(
        update(QuotaPeriod)
        .where(QuotaPeriod.id == usage.period_id)
        .values(
            reserved_tokens=QuotaPeriod.reserved_tokens - usage.reserved_tokens,
            used_tokens=QuotaPeriod.used_tokens + usage.total_tokens,
        )
    )
    if usage.chat_id:
        if replace_id is not None:
            if status == "completed" and content.strip():
                await db.execute(
                    update(Message)
                    .where(
                        Message.id == replace_id,
                        Message.chat_id == usage.chat_id,
                        Message.role == "assistant",
                    )
                    .values(content=content, sources=usage.sources, created_at=datetime.now(UTC))
                )
        elif content:
            db.add(
                Message(
                    chat_id=usage.chat_id, role="assistant", content=content, sources=usage.sources
                )
            )
        await db.execute(
            update(Chat)
            .where(Chat.id == usage.chat_id, Chat.active_request_id == usage.id)
            .values(active_request_id=None, updated_at=datetime.now(UTC))
        )
    await db.flush()
    await notify_thresholds(db, usage)
    await db.commit()
    return usage
