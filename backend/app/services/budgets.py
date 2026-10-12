from decimal import ROUND_CEILING, Decimal
from uuid import uuid4

from fastapi import HTTPException
from sqlalchemy import case, func, select
from sqlalchemy.dialects.postgresql import insert

from app.models import Department, Notification, Organization, QuotaPeriod, Usage, User
from app.services.quotas import period_bounds


async def lock_organization(db, organization_id):
    return await db.scalar(
        select(Organization)
        .where(Organization.id == organization_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )


async def scopes(db, user):
    org = await db.get(Organization, user.organization_id)
    rows = [("organization", org.id, org.name, org.monthly_budget, None)]
    if user.department_id:
        department = await db.get(Department, user.department_id)
        if department:
            rows.append(
                (
                    "department",
                    department.id,
                    department.name,
                    department.monthly_budget,
                    Usage.department_id == department.id,
                )
            )
    rows.append(
        ("employee", user.id, user.full_name, user.monthly_budget, Usage.user_id == user.id)
    )
    return org, rows


async def spend(db, org, condition=None):
    start, end = period_bounds(org.timezone)
    query = select(
        func.coalesce(
            func.sum(
                case((Usage.status == "pending", Usage.reserved_cost), else_=Usage.estimated_cost)
            ),
            0,
        ),
        func.count().filter(
            ((Usage.status != "pending") & Usage.estimated_cost.is_(None) & Usage.dispatched)
            | ((Usage.status == "pending") & Usage.reserved_cost.is_(None))
        ),
        func.coalesce(func.sum(case((Usage.status == "pending", Usage.reserved_cost), else_=0)), 0),
    ).where(Usage.organization_id == org.id, Usage.created_at >= start, Usage.created_at < end)
    if condition is not None:
        query = query.where(condition)
    used, unknown, reserved = (await db.execute(query)).one()
    return Decimal(used), unknown, Decimal(reserved)


async def check_budget(db, user, model, input_bound, output_bound):
    org, rows = await scopes(db, user)
    bounded = any(limit is not None for _, _, _, limit, _ in rows)
    known = model.input_price is not None and model.output_price is not None
    if bounded and not known:
        raise HTTPException(
            409, "Для денежного бюджета администратор должен указать обе цены модели."
        )
    cost = (
        (input_bound * model.input_price + output_bound * model.output_price) / 1_000_000
        if known
        else None
    )
    if cost is not None:
        cost = cost.quantize(Decimal("0.00000001"), rounding=ROUND_CEILING)
    for _, _, label, limit, condition in rows:
        if limit is None:
            continue
        used, unknown, _ = await spend(db, org, condition)
        if unknown:
            raise HTTPException(
                409, f"Бюджет «{label}»: есть расходы без цены. Проверьте историю использования."
            )
        if used + cost > limit:
            raise HTTPException(
                429,
                f"Недостаточно месячного бюджета USD: {label}. Уменьшите максимальный ответ или обратитесь к администратору.",
            )
    return cost


async def add_notification(db, org, recipient, key, title, body):
    await db.execute(
        insert(Notification)
        .values(
            id=uuid4(),
            organization_id=org.id,
            user_id=recipient,
            key=key,
            title=title,
            body=body,
            is_read=False,
        )
        .on_conflict_do_nothing(index_elements=["user_id", "key"])
    )


async def notify_thresholds(db, usage):
    user = await db.get(User, usage.user_id)
    org, rows = await scopes(db, user)
    rows = [r for r in rows if r[0] != "department"]
    if usage.department_id:
        dep = await db.get(Department, usage.department_id)
        if dep:
            rows.append(
                ("department", dep.id, dep.name, dep.monthly_budget, Usage.department_id == dep.id)
            )
    start, _ = period_bounds(org.timezone)
    admins = list(
        (
            await db.scalars(
                select(User.id).where(
                    User.organization_id == org.id,
                    User.role == "admin",
                    User.is_active,
                    ~User.is_deleted,
                )
            )
        ).all()
    )
    for kind, identity, label, limit, condition in rows:
        if limit is None or limit <= 0:
            continue
        used, _, _ = await spend(db, org, condition)
        percent = int(used * 100 / limit)
        for threshold in [org.alert_percent, 100]:
            if percent >= threshold:
                recipients = list(set(admins + ([user.id] if kind == "employee" else [])))
                for recipient in recipients:
                    await add_notification(
                        db,
                        org,
                        recipient,
                        f"budget:{kind}:{identity}:{start.date()}:{threshold}",
                        f"Бюджет: {label} · {threshold}%",
                        f"Учтено и зарезервировано {used:.4f} USD из {limit:.2f} USD за месяц.",
                    )
    period = await db.get(QuotaPeriod, usage.period_id)
    if (
        user.monthly_token_limit > 0
        and period.used_tokens * 100 >= user.monthly_token_limit * org.alert_percent
    ):
        await add_notification(
            db,
            org,
            user.id,
            f"tokens:{period.id}:{org.alert_percent}",
            "Месячная квота заканчивается",
            f"Использовано {period.used_tokens} из {user.monthly_token_limit} токенов.",
        )
