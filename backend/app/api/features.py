from datetime import UTC, datetime
from uuid import UUID

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, UploadFile
from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.db import get_db
from app.dependencies import admin_user, current_user, user_rate_limit
from app.models import (
    Assistant,
    AuditEvent,
    AuthSession,
    ChatFolder,
    Credential,
    Department,
    DepartmentModelAccess,
    Document,
    DocumentChunk,
    EmployeeModelAccess,
    Notification,
    Organization,
    QuotaPeriod,
    Usage,
    User,
)
from app.repositories.resources import tenant_resource
from app.schemas.features import (
    AccessSettings,
    AssistantInput,
    BudgetInput,
    DepartmentInput,
    FolderInput,
)
from app.security.crypto import decode
from app.services import documents
from app.services.audit import record
from app.services.budgets import lock_organization, spend
from app.services.management import employee, guard_last_admin, verify_model_ids
from app.services.quotas import get_period, period_bounds

router = APIRouter(tags=["Workspace"])


@router.get("/setup")
async def setup(user: User = Depends(admin_user), db: AsyncSession = Depends(get_db)):
    credentials = (
        await db.scalars(
            select(Credential).where(
                Credential.organization_id == user.organization_id,
                Credential.is_active,
                Credential.provider != "mock",
            )
        )
    ).all()
    from app.services.management import list_models

    available = await list_models(db, user, True)
    all_models = await list_models(db, user, False)
    return {
        "steps": [
            {
                "id": "provider",
                "label": "Подключить API",
                "description": "Добавьте ключ и проверьте подключение.",
                "to": "/admin/providers",
                "done": any(c.check_ok for c in credentials),
            },
            {
                "id": "model",
                "label": "Выбрать модель",
                "description": "Подключите текстовую модель из каталога.",
                "to": "/admin/providers",
                "done": any(
                    m.provider != "mock"
                    and m.is_enabled
                    and m.provider_active
                    and m.chat_compatible
                    for m in all_models
                ),
            },
            {
                "id": "access",
                "label": "Назначить себе доступ",
                "description": "Разрешите модель для своего аккаунта.",
                "to": "/admin/limits",
                "done": any(m.provider != "mock" and m.chat_compatible for m in available),
            },
            {
                "id": "chat",
                "label": "Первый ответ AI",
                "description": "Отправьте сообщение и получите ответ.",
                "to": "/chat",
                "done": bool(
                    await db.scalar(
                        select(Usage.id)
                        .where(
                            Usage.organization_id == user.organization_id,
                            Usage.status == "completed",
                            ~Usage.model_label.startswith("mock/"),
                        )
                        .limit(1)
                    )
                ),
            },
            {
                "id": "team",
                "label": "Пригласить команду",
                "description": "Добавьте коллег и распределите доступ.",
                "to": "/admin/employees",
                "done": bool(
                    await db.scalar(
                        select(User.id)
                        .where(
                            User.organization_id == user.organization_id,
                            User.id != user.id,
                            ~User.is_deleted,
                        )
                        .limit(1)
                    )
                ),
            },
        ]
    }


@router.put("/employees/{employee_id}/settings", status_code=204)
async def settings(
    employee_id: UUID,
    data: AccessSettings,
    user: User = Depends(admin_user),
    db: AsyncSession = Depends(get_db),
):
    org = await lock_organization(db, user.organization_id)
    target = (
        await guard_last_admin(db, user, employee_id)
        if data.role == "employee"
        else await employee(db, user, employee_id, lock=True)
    )
    await verify_model_ids(
        db, user.organization_id, data.model_ids, [a.model_id for a in target.model_access]
    )
    period, _ = await get_period(db, target)
    period = await db.scalar(
        select(QuotaPeriod).where(QuotaPeriod.id == period.id).with_for_update()
    )
    if data.monthly_token_limit < period.used_tokens + period.reserved_tokens:
        raise HTTPException(409, "Лимит не может быть меньше расхода и активных резервов")
    if data.monthly_budget is not None:
        used, unknown, _ = await spend(db, org, Usage.user_id == target.id)
        if unknown or used > data.monthly_budget:
            raise HTTPException(409, "Бюджет меньше расхода либо история содержит запросы без цены")
    if "department_id" in data.model_fields_set and data.department_id:
        await tenant_resource(db, Department, data.department_id, org.id)
    before = {
        "limit": target.monthly_token_limit,
        "model_ids": [str(a.model_id) for a in target.model_access],
    }
    target.monthly_token_limit, target.monthly_budget = (
        data.monthly_token_limit,
        data.monthly_budget,
    )
    for key in ("full_name", "role", "department_id"):
        if key in data.model_fields_set:
            value = getattr(data, key)
            if value is not None or key == "department_id":
                setattr(target, key, value)
    await db.execute(delete(EmployeeModelAccess).where(EmployeeModelAccess.user_id == target.id))
    db.add_all([EmployeeModelAccess(user_id=target.id, model_id=m) for m in set(data.model_ids)])
    record(
        db,
        user,
        "employee.settings",
        target.id,
        {
            "before": before,
            "after": {
                "limit": target.monthly_token_limit,
                "model_ids": [str(m) for m in data.model_ids],
                "monthly_budget": str(data.monthly_budget)
                if data.monthly_budget is not None
                else None,
            },
        },
    )
    await db.commit()


@router.get("/departments")
async def departments(user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    rows = (
        await db.scalars(
            select(Department)
            .where(Department.organization_id == user.organization_id)
            .order_by(Department.name)
        )
    ).all()
    result = []
    for d in rows:
        ids = list(
            (
                await db.scalars(
                    select(DepartmentModelAccess.model_id).where(
                        DepartmentModelAccess.department_id == d.id
                    )
                )
            ).all()
        )
        result.append(
            {
                "id": d.id,
                "name": d.name,
                "monthly_budget": d.monthly_budget if user.role == "admin" else None,
                "model_ids": ids,
                "members": await db.scalar(
                    select(func.count())
                    .select_from(User)
                    .where(User.department_id == d.id, ~User.is_deleted)
                ),
            }
        )
    return result


async def save_department(db, user, data, department_id=None):
    await lock_organization(db, user.organization_id)
    row = (
        await tenant_resource(db, Department, department_id, user.organization_id)
        if department_id
        else Department(organization_id=user.organization_id)
    )
    retained = (
        list(
            (
                await db.scalars(
                    select(DepartmentModelAccess.model_id).where(
                        DepartmentModelAccess.department_id == department_id
                    )
                )
            ).all()
        )
        if department_id
        else []
    )
    await verify_model_ids(db, user.organization_id, data.model_ids, retained)
    if department_id and data.monthly_budget is not None:
        org = await db.get(Organization, user.organization_id)
        used, unknown, _ = await spend(db, org, Usage.department_id == row.id)
        if unknown or used > data.monthly_budget:
            raise HTTPException(409, "Бюджет меньше расхода либо есть запросы без цены")
    row.name, row.monthly_budget = data.name.strip(), data.monthly_budget
    if not row.name:
        raise HTTPException(422, "Введите название")
    db.add(row)
    await db.flush()
    await db.execute(
        delete(DepartmentModelAccess).where(DepartmentModelAccess.department_id == row.id)
    )
    db.add_all(
        [DepartmentModelAccess(department_id=row.id, model_id=m) for m in set(data.model_ids)]
    )
    record(db, user, "department.save", row.id, {"name": row.name})
    await db.commit()
    return {"id": row.id}


@router.post("/departments", status_code=201)
async def create_department(
    data: DepartmentInput, user: User = Depends(admin_user), db: AsyncSession = Depends(get_db)
):
    return await save_department(db, user, data)


@router.put("/departments/{department_id}")
async def update_department(
    department_id: UUID,
    data: DepartmentInput,
    user: User = Depends(admin_user),
    db: AsyncSession = Depends(get_db),
):
    return await save_department(db, user, data, department_id)


@router.delete("/departments/{department_id}", status_code=204)
async def remove_department(
    department_id: UUID, user: User = Depends(admin_user), db: AsyncSession = Depends(get_db)
):
    await lock_organization(db, user.organization_id)
    row = await tenant_resource(db, Department, department_id, user.organization_id)
    if await db.scalar(select(Usage.id).where(Usage.department_id == row.id).limit(1)):
        raise HTTPException(
            409,
            "Отдел с историей расходов нельзя удалить. Перенесите сотрудников и снимите доступ к моделям.",
        )
    record(db, user, "department.delete", row.id, {"name": row.name})
    await db.delete(row)
    await db.commit()


@router.get("/budgets")
async def budgets(user: User = Depends(admin_user), db: AsyncSession = Depends(get_db)):
    org = await db.get(Organization, user.organization_id)
    rows = [("organization", org.id, org.name, org.monthly_budget, None)]
    for d in (
        await db.scalars(
            select(Department).where(Department.organization_id == org.id).order_by(Department.name)
        )
    ).all():
        rows.append(("department", d.id, d.name, d.monthly_budget, Usage.department_id == d.id))
    for u in (
        await db.scalars(
            select(User)
            .where(User.organization_id == org.id, ~User.is_deleted)
            .order_by(User.full_name)
        )
    ).all():
        rows.append(("employee", u.id, u.full_name, u.monthly_budget, Usage.user_id == u.id))
    items = []
    for kind, identity, name, limit, condition in rows:
        effective, unknown, reserved = await spend(db, org, condition)
        items.append(
            {
                "kind": kind,
                "id": identity,
                "name": name,
                "monthly_budget": limit,
                "used": effective - reserved,
                "reserved": reserved,
                "unknown_requests": unknown,
            }
        )
    start, end = period_bounds(org.timezone)
    return {
        "items": items,
        "alert_percent": org.alert_percent,
        "period_start": start,
        "period_end": end,
        "mail_configured": bool(get_settings().smtp_host),
    }


@router.put("/budgets/organization", status_code=204)
async def budget(
    data: BudgetInput, user: User = Depends(admin_user), db: AsyncSession = Depends(get_db)
):
    org = await lock_organization(db, user.organization_id)
    used, unknown, _ = await spend(db, org)
    if data.monthly_budget is not None and (unknown or used > data.monthly_budget):
        raise HTTPException(409, "Бюджет меньше расхода либо есть запросы без цены")
    org.monthly_budget, org.alert_percent = data.monthly_budget, data.alert_percent
    record(
        db,
        user,
        "budget.organization",
        org.name,
        {"monthly_budget": str(data.monthly_budget), "alert_percent": data.alert_percent},
    )
    await db.commit()


async def accessible_assistant(db, user, assistant_id):
    row = await tenant_resource(db, Assistant, assistant_id, user.organization_id)
    if not row.is_active or (
        row.department_id and row.department_id != user.department_id and user.role != "admin"
    ):
        raise HTTPException(404, "Помощник недоступен")
    return row


def assistant_view(row):
    return {
        k: getattr(row, k)
        for k in (
            "id",
            "name",
            "description",
            "instructions",
            "starter_prompt",
            "model_id",
            "use_knowledge",
            "department_id",
            "is_active",
        )
    }


@router.get("/assistants")
async def assistants(user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    q = (
        select(Assistant)
        .where(Assistant.organization_id == user.organization_id)
        .order_by(Assistant.name)
    )
    if user.role != "admin":
        q = q.where(
            Assistant.is_active,
            (Assistant.department_id.is_(None))
            | (Assistant.department_id == user.department_id if user.department_id else False),
        )
    return [assistant_view(a) for a in (await db.scalars(q)).all()]


async def save_assistant(db, user, data, assistant_id=None):
    if data.department_id:
        await tenant_resource(db, Department, data.department_id, user.organization_id)
    if data.model_id:
        await verify_model_ids(db, user.organization_id, [data.model_id])
    row = (
        await tenant_resource(db, Assistant, assistant_id, user.organization_id)
        if assistant_id
        else Assistant(organization_id=user.organization_id)
    )
    for k, v in data.model_dump().items():
        setattr(row, k, v)
    db.add(row)
    await db.flush()
    record(db, user, "assistant.save", row.id, {"name": row.name})
    await db.commit()
    return assistant_view(row)


@router.post("/assistants", status_code=201)
async def create_assistant(
    data: AssistantInput, user: User = Depends(admin_user), db: AsyncSession = Depends(get_db)
):
    return await save_assistant(db, user, data)


@router.put("/assistants/{assistant_id}")
async def update_assistant(
    assistant_id: UUID,
    data: AssistantInput,
    user: User = Depends(admin_user),
    db: AsyncSession = Depends(get_db),
):
    return await save_assistant(db, user, data, assistant_id)


@router.delete("/assistants/{assistant_id}", status_code=204)
async def remove_assistant(
    assistant_id: UUID, user: User = Depends(admin_user), db: AsyncSession = Depends(get_db)
):
    row = await tenant_resource(db, Assistant, assistant_id, user.organization_id)
    record(db, user, "assistant.delete", row.id, {"name": row.name})
    await db.delete(row)
    await db.commit()


@router.get("/documents")
async def list_documents(
    kind: str = Query("knowledge", pattern="^(knowledge|attachment)$"),
    chat_id: UUID | None = None,
    search: str = Query("", max_length=120),
    page: int = Query(1, ge=1),
    user: User = Depends(current_user),
    db: AsyncSession = Depends(get_db),
):
    q = select(Document).where(
        documents.visible(user), Document.kind == kind, Document.name.ilike(f"%{search}%")
    )
    if kind == "attachment":
        if not chat_id:
            raise HTTPException(422, "Укажите диалог")
        await documents.own_chat(db, chat_id, user)
        q = q.where(Document.chat_id == chat_id)
    return [
        documents.document_view(d)
        for d in (
            await db.scalars(
                q.order_by(Document.updated_at.desc()).offset((page - 1) * 50).limit(50)
            )
        ).all()
    ]


@router.post("/documents", status_code=201, dependencies=[Depends(user_rate_limit)])
async def upload(
    file: UploadFile = File(),
    kind: str = Form("attachment"),
    chat_id: UUID | None = Form(None),
    department_id: UUID | None = Form(None),
    user: User = Depends(current_user),
    db: AsyncSession = Depends(get_db),
):
    if kind not in {"attachment", "knowledge"}:
        raise HTTPException(422, "Неизвестный тип документа")
    return await documents.upload(db, user, file, kind, chat_id, department_id)


@router.put("/documents/{document_id}", dependencies=[Depends(user_rate_limit)])
async def replace_document(
    document_id: UUID,
    file: UploadFile = File(),
    department_id: UUID | None = Form(None),
    user: User = Depends(admin_user),
    db: AsyncSession = Depends(get_db),
):
    return await documents.upload(
        db, user, file, "knowledge", department_id=department_id, document_id=document_id
    )


@router.get("/documents/{document_id}")
async def document_detail(
    document_id: UUID,
    page: int = Query(1, ge=1),
    user: User = Depends(current_user),
    db: AsyncSession = Depends(get_db),
):
    row = await documents.get_document(db, user, document_id)
    chunks = (
        await db.scalars(
            select(DocumentChunk)
            .where(DocumentChunk.document_id == row.id)
            .order_by(DocumentChunk.ordinal, DocumentChunk.id)
            .offset((page - 1) * 100)
            .limit(100)
        )
    ).all()
    total = await db.scalar(
        select(func.count()).select_from(DocumentChunk).where(DocumentChunk.document_id == row.id)
    )
    return {
        **documents.document_view(row),
        "chunks": [{"locator": c.locator, "content": c.content} for c in chunks],
        "total_chunks": total,
        "page": page,
    }


@router.delete("/documents/{document_id}", status_code=204)
async def remove_document(
    document_id: UUID, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)
):
    row = await documents.get_document(db, user, document_id, edit=True)
    if row.kind == "knowledge":
        record(db, user, "knowledge.delete", row.id, {"name": row.name})
    await db.delete(row)
    await db.commit()


@router.get("/folders")
async def folders(user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    return [
        {"id": f.id, "name": f.name}
        for f in (
            await db.scalars(
                select(ChatFolder)
                .where(
                    ChatFolder.user_id == user.id,
                    ChatFolder.organization_id == user.organization_id,
                )
                .order_by(ChatFolder.name)
            )
        ).all()
    ]


@router.post("/folders", status_code=201)
async def create_folder(
    data: FolderInput, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)
):
    row = ChatFolder(user_id=user.id, organization_id=user.organization_id, name=data.name.strip())
    if not row.name:
        raise HTTPException(422, "Введите название")
    db.add(row)
    await db.commit()
    return {"id": row.id, "name": row.name}


@router.patch("/folders/{folder_id}")
async def rename_folder(
    folder_id: UUID,
    data: FolderInput,
    user: User = Depends(current_user),
    db: AsyncSession = Depends(get_db),
):
    row = await own_folder(db, user, folder_id)
    row.name = data.name.strip()
    if not row.name:
        raise HTTPException(422, "Введите название")
    await db.commit()
    return {"id": row.id, "name": row.name}


async def own_folder(db, user, folder_id):
    row = await db.scalar(
        select(ChatFolder).where(
            ChatFolder.id == folder_id,
            ChatFolder.user_id == user.id,
            ChatFolder.organization_id == user.organization_id,
        )
    )
    if not row:
        raise HTTPException(404, "Папка не найдена")
    return row


@router.delete("/folders/{folder_id}", status_code=204)
async def remove_folder(
    folder_id: UUID, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)
):
    await db.delete(await own_folder(db, user, folder_id))
    await db.commit()


@router.get("/audit")
async def audit(
    search: str = Query("", max_length=120),
    page: int = Query(1, ge=1),
    user: User = Depends(admin_user),
    db: AsyncSession = Depends(get_db),
):
    filters = [AuditEvent.organization_id == user.organization_id]
    if search:
        filters.append(
            AuditEvent.actor_name.ilike(f"%{search}%")
            | AuditEvent.action.ilike(f"%{search}%")
            | AuditEvent.target.ilike(f"%{search}%")
        )
    rows = (
        await db.scalars(
            select(AuditEvent)
            .where(*filters)
            .order_by(AuditEvent.created_at.desc(), AuditEvent.id)
            .offset((page - 1) * 30)
            .limit(30)
        )
    ).all()
    return {
        "items": [
            {
                k: getattr(r, k)
                for k in ("id", "actor_name", "action", "target", "details", "created_at")
            }
            for r in rows
        ],
        "total": await db.scalar(select(func.count()).select_from(AuditEvent).where(*filters)),
    }


@router.get("/notifications")
async def notifications(
    page: int = Query(1, ge=1),
    user: User = Depends(current_user),
    db: AsyncSession = Depends(get_db),
):
    rows = (
        await db.scalars(
            select(Notification)
            .where(Notification.user_id == user.id)
            .order_by(Notification.created_at.desc())
            .offset((page - 1) * 30)
            .limit(30)
        )
    ).all()
    return {
        "items": [
            {k: getattr(n, k) for k in ("id", "title", "body", "is_read", "created_at")}
            for n in rows
        ],
        "unread": await db.scalar(
            select(func.count())
            .select_from(Notification)
            .where(Notification.user_id == user.id, ~Notification.is_read)
        ),
    }


@router.patch("/notifications/{notification_id}", status_code=204)
async def read_notification(
    notification_id: UUID, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)
):
    row = await db.scalar(
        select(Notification).where(
            Notification.id == notification_id, Notification.user_id == user.id
        )
    )
    if not row:
        raise HTTPException(404, "Уведомление не найдено")
    row.is_read = True
    await db.commit()


@router.get("/auth/sessions")
async def sessions(
    request: Request, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)
):
    sid = decode(request.headers["authorization"].split()[1], "access")["sid"]
    rows = (
        await db.scalars(
            select(AuthSession)
            .where(
                AuthSession.user_id == user.id,
                ~AuthSession.revoked,
                AuthSession.expires_at > datetime.now(UTC),
            )
            .order_by(AuthSession.created_at.desc())
        )
    ).all()
    return [
        {
            "id": s.id,
            "created_at": s.created_at,
            "expires_at": s.expires_at,
            "current": str(s.id) == sid,
        }
        for s in rows
    ]


@router.delete("/auth/sessions/{session_id}", status_code=204)
async def revoke_session(
    session_id: UUID, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)
):
    row = await db.scalar(
        select(AuthSession).where(AuthSession.id == session_id, AuthSession.user_id == user.id)
    )
    if not row:
        raise HTTPException(404, "Сессия не найдена")
    row.revoked = True
    record(db, user, "session.revoke", row.id)
    await db.commit()


@router.post("/budgets/reconcile")
async def reconcile(user: User = Depends(admin_user), db: AsyncSession = Depends(get_db)):
    from app.models import AvailableModel

    org = await lock_organization(db, user.organization_id)
    start, end = period_bounds(org.timezone)
    rows = (
        await db.scalars(
            select(Usage)
            .where(
                Usage.organization_id == org.id,
                Usage.created_at >= start,
                Usage.created_at < end,
                Usage.status != "pending",
                Usage.estimated_cost.is_(None),
                Usage.dispatched,
            )
            .with_for_update()
        )
    ).all()
    changed = 0
    for usage in rows:
        model = await db.get(AvailableModel, usage.model_id) if usage.model_id else None
        if usage.total_tokens == 0:
            usage.estimated_cost = 0
            changed += 1
        elif model and model.input_price is not None and model.output_price is not None:
            usage.input_price_snapshot, usage.output_price_snapshot = (
                model.input_price,
                model.output_price,
            )
            usage.estimated_cost = (
                usage.input_tokens * model.input_price + usage.output_tokens * model.output_price
            ) / 1_000_000
            changed += 1
    record(
        db,
        user,
        "budget.reconcile",
        org.id,
        {"updated": changed, "basis": "Current model prices for previously unpriced requests only"},
    )
    await db.commit()
    return {"updated": changed, "remaining": len(rows) - changed}
