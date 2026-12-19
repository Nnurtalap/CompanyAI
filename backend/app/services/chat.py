import asyncio
import hashlib
import json
import logging
import time
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from uuid import UUID

import httpx
from fastapi import HTTPException
from sqlalchemy import or_, select, update
from sqlalchemy.orm import selectinload

from app.config import get_settings
from app.db import Session
from app.llm.base import LLMEvent, LLMProvider, ProviderError
from app.llm.providers import make_provider
from app.models import (
    AvailableModel,
    Chat,
    DepartmentModelAccess,
    EmployeeModelAccess,
    Message,
    Usage,
    User,
)
from app.repositories.resources import own_chat
from app.schemas.contracts import GenerateOut, UsageOut
from app.services.budgets import check_budget, lock_organization
from app.services.catalog import capability
from app.services.documents import context
from app.services.quotas import reserve, settle

log = logging.getLogger(__name__)


@dataclass
class Prepared:
    usage_id: UUID
    provider: LLMProvider
    model: str
    messages: list[dict]
    max_output: int
    temperature: float | None
    reserved: int
    input_bound: int
    replace_id: UUID | None = None


async def allowed_model(db, user, model_id):
    model = await db.scalar(
        select(AvailableModel)
        .where(
            AvailableModel.id == model_id,
            AvailableModel.organization_id == user.organization_id,
            or_(
                select(EmployeeModelAccess.user_id)
                .where(
                    EmployeeModelAccess.user_id == user.id,
                    EmployeeModelAccess.model_id == AvailableModel.id,
                )
                .exists(),
                select(DepartmentModelAccess.department_id)
                .where(
                    DepartmentModelAccess.department_id == user.department_id,
                    DepartmentModelAccess.model_id == AvailableModel.id,
                )
                .exists()
                if user.department_id
                else False,
            ),
            AvailableModel.is_enabled.is_(True),
        )
        .options(selectinload(AvailableModel.credential))
    )
    if (
        not model
        or model.credential.organization_id != user.organization_id
        or not model.credential.is_active
    ):
        raise HTTPException(403, "Доступ к модели запрещён")
    if not capability(model.credential.provider, model.model_identifier)["chat_compatible"]:
        raise HTTPException(
            422, "Эта модель не поддерживает текстовый чат. Выберите текстовую модель."
        )
    return model


async def create_chat(db, user, data):
    if data.assistant_id:
        from app.api.features import accessible_assistant

        assistant = await accessible_assistant(db, user, data.assistant_id)
        if not data.selected_model_id and assistant.model_id:
            data.selected_model_id = assistant.model_id
        data.use_knowledge = data.use_knowledge or assistant.use_knowledge
    if data.folder_id:
        from app.api.features import own_folder

        await own_folder(db, user, data.folder_id)
    if data.selected_model_id:
        await allowed_model(db, user, data.selected_model_id)
    chat = Chat(user_id=user.id, organization_id=user.organization_id, **data.model_dump())
    db.add(chat)
    await db.commit()
    return chat


async def rename_chat(db, user, chat_id, data):
    chat = await own_chat(db, chat_id, user)
    if chat.active_request_id:
        raise HTTPException(409, "Сначала остановите генерацию")
    if data.folder_id:
        from app.api.features import own_folder

        await own_folder(db, user, data.folder_id)
    if data.assistant_id:
        from app.api.features import accessible_assistant

        await accessible_assistant(db, user, data.assistant_id)
    for key, value in data.model_dump(exclude_unset=True).items():
        if value is not None or key in {"folder_id", "assistant_id"}:
            setattr(chat, key, value)
    await db.commit()
    return chat


async def delete_chat(db, user, chat_id):
    chat = await db.scalar(
        select(Chat)
        .where(
            Chat.id == chat_id,
            Chat.user_id == user.id,
            Chat.organization_id == user.organization_id,
        )
        .with_for_update()
    )
    if not chat:
        raise HTTPException(404, "Диалог не найден")
    if chat.active_request_id:
        raise HTTPException(409, "Сначала остановите генерацию")
    await db.delete(chat)
    await db.commit()


async def prepare(db, actor, chat_id, data) -> Prepared:
    # Serialize access/quota changes and requests for the same employee.
    await lock_organization(db, actor.organization_id)
    user = await db.scalar(
        select(User)
        .where(User.id == actor.id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if not user.is_active or user.is_deleted:
        raise HTTPException(403, "Аккаунт отключён")
    model = await allowed_model(db, user, data.model_id)
    if data.temperature is not None and not model.supports_temperature:
        raise HTTPException(422, "Эта модель не поддерживает настройку temperature")
    chat = await own_chat(db, chat_id, user, (selectinload(Chat.messages),))
    chat = await db.scalar(select(Chat).where(Chat.id == chat_id).with_for_update())
    request_hash = hashlib.sha256((str(chat_id) + data.model_dump_json()).encode()).hexdigest()
    previous = await db.scalar(
        select(Usage).where(Usage.user_id == user.id, Usage.idempotency_key == data.idempotency_key)
    )
    if previous:
        raise HTTPException(
            409,
            "Этот запрос уже принят; обновите историю диалога"
            if previous.request_hash == request_hash
            else "Idempotency key использован для другого запроса",
        )
    if chat.active_request_id:
        raise HTTPException(409, "В диалоге уже идёт генерация")
    history = list(chat.messages)
    if data.regenerate:
        if not history:
            raise HTTPException(400, "Нет ответа для повторной генерации")
        if history[-1].role == "assistant":
            history = history[:-1]
        if not history or history[-1].role != "user":
            raise HTTPException(400, "Нет запроса для повторной генерации")
    elif not data.content.strip():
        raise HTTPException(422, "Сообщение не может быть пустым")
    system_prompt = data.system_prompt
    use_knowledge = data.use_knowledge if data.use_knowledge is not None else chat.use_knowledge
    if chat.assistant_id:
        from app.api.features import accessible_assistant

        assistant = await accessible_assistant(db, user, chat.assistant_id)
        system_prompt = assistant.instructions
        use_knowledge = use_knowledge or assistant.use_knowledge
    knowledge_context, sources = (
        await context(
            db, user, chat_id, data.content or history[-1].content, data.document_ids, use_knowledge
        )
        if use_knowledge or data.document_ids
        else ("", [])
    )
    if knowledge_context:
        system_prompt += "\n\n" + knowledge_context
    messages = [{"role": "system", "content": system_prompt}] + [
        {"role": m.role, "content": m.content} for m in history
    ]
    if not data.regenerate:
        messages.append({"role": "user", "content": data.content.strip()})
    if len(messages) > 100 or sum(len(m["content"].encode()) for m in messages) > 48000:
        raise HTTPException(413, "История слишком длинная; создайте новый диалог")
    provider = make_provider(model.credential)
    input_bound = provider.input_bound(messages)
    # Gemini can produce internal reasoning separately from visible output.
    extra = 32768 if model.credential.provider == "gemini" else 0
    amount = input_bound + data.max_output_tokens + extra
    reserved_cost = await check_budget(db, user, model, input_bound, data.max_output_tokens + extra)
    period_id = await reserve(db, user, amount)
    usage = Usage(
        organization_id=user.organization_id,
        user_id=user.id,
        model_id=model.id,
        model_label=f"{model.credential.provider}/{model.model_identifier}",
        department_id=user.department_id,
        reserved_cost=reserved_cost,
        input_price_snapshot=model.input_price,
        output_price_snapshot=model.output_price,
        sources=sources,
        chat_id=chat.id,
        period_id=period_id,
        idempotency_key=data.idempotency_key,
        request_hash=request_hash,
        reserved_tokens=amount,
        expires_at=datetime.now(UTC) + timedelta(seconds=get_settings().provider_timeout + 120),
    )
    db.add(usage)
    await db.flush()
    chat.active_request_id, chat.selected_model_id = usage.id, model.id
    chat.updated_at = datetime.now(UTC)
    # Keep the original reply available until the replacement has succeeded.
    replace_id = (
        chat.messages[-1].id if data.regenerate and len(history) < len(chat.messages) else None
    )
    if not data.regenerate:
        db.add(
            Message(
                chat_id=chat.id,
                role="user",
                content=data.content.strip(),
                sources=[s for s in sources if UUID(s["document_id"]) in set(data.document_ids)],
            )
        )
        if chat.title == "Новый диалог":
            chat.title = data.content.strip()[:65]
    await db.commit()
    return Prepared(
        usage.id,
        provider,
        model.model_identifier,
        messages,
        data.max_output_tokens,
        data.temperature,
        amount,
        input_bound,
        replace_id,
    )


def event(name: str, data) -> str:
    return f"event: {name}\ndata: {json.dumps(data, ensure_ascii=False, default=str)}\n\n"


async def execute(prepared: Prepared):
    started = time.monotonic()
    text, exact, status, error = "", None, "completed", None
    dispatched = False
    try:
        yield "start", {"request_id": str(prepared.usage_id)}
        async with Session() as db:
            await db.execute(
                update(Usage)
                .where(Usage.id == prepared.usage_id, Usage.status == "pending")
                .values(dispatched=True)
            )
            await db.commit()
        dispatched = True
        async with asyncio.timeout(get_settings().provider_timeout):
            async for piece in prepared.provider.stream(
                prepared.model, prepared.messages, prepared.max_output, prepared.temperature
            ):
                if piece.text:
                    text += piece.text
                    if len(text.encode()) > 262144:
                        raise ProviderError("response_too_large", "Превышен размер ответа")
                    yield "delta", {"text": piece.text}
                if (
                    piece.exact
                    and piece.input_tokens is not None
                    and piece.output_tokens is not None
                ):
                    exact = piece
        if not text.strip():
            raise ProviderError(
                "empty_response",
                "Модель не вернула текст. Попробуйте другую модель или увеличьте лимит ответа.",
            )
    except (asyncio.CancelledError, GeneratorExit):
        status = "cancelled"
        raise
    except (httpx.TimeoutException, TimeoutError):
        status, error = (
            "failed",
            {"code": "provider_timeout", "message": "Провайдер не ответил вовремя"},
        )
    except ProviderError as exc:
        status, error = "failed", {"code": exc.code, "message": exc.message}
        if exc.rejected:
            exact = LLMEvent(input_tokens=0, output_tokens=0, exact=True)
    except Exception:
        # Do not log upstream exception strings: they may contain secrets.
        log.error("Generation failed for request %s", prepared.usage_id)
        status, error = (
            "failed",
            {"code": "provider_error", "message": "Не удалось получить ответ провайдера"},
        )
    finally:
        # Unknown usage after dispatch is charged conservatively, not silently refunded.
        input_tokens = exact.input_tokens if exact else prepared.input_bound if dispatched else 0
        output_tokens = (
            exact.output_tokens
            if exact
            else prepared.reserved - prepared.input_bound
            if dispatched
            else 0
        )

        async def finalize():
            async with Session() as db:
                return await settle(
                    db,
                    prepared.usage_id,
                    input_tokens,
                    output_tokens,
                    status,
                    exact is None,
                    text,
                    duration_ms=int((time.monotonic() - started) * 1000),
                    replace_id=prepared.replace_id,
                )

        task = asyncio.create_task(finalize())
        try:
            usage = await asyncio.shield(task)
        except asyncio.CancelledError:
            await task
            raise
    yield "usage", UsageOut.model_validate(usage).model_dump(mode="json")
    if error:
        yield "error", error
    else:
        yield "done", {"request_id": str(prepared.usage_id)}


async def stream_response(prepared: Prepared):
    from contextlib import aclosing

    async with aclosing(execute(prepared)) as execution:
        async for name, data in execution:
            yield event(name, data)


async def generate_response(prepared: Prepared):
    text, usage, error = "", None, None
    async for name, data in execute(prepared):
        if name == "delta":
            text += data["text"]
        elif name == "usage":
            usage = data
        elif name == "error":
            error = data
    if error:
        raise HTTPException(502, error["message"])
    return GenerateOut(content=text, usage=UsageOut.model_validate(usage))


async def reap_reservations():
    # A killed process cannot run finally. Recovery uses the same idempotent settlement.
    while True:
        try:
            async with Session() as db:
                rows = (
                    await db.scalars(
                        select(Usage)
                        .where(Usage.status == "pending", Usage.expires_at < datetime.now(UTC))
                        .limit(50)
                    )
                ).all()
            for row in rows:
                async with Session() as db:
                    await settle(
                        db,
                        row.id,
                        row.reserved_tokens if row.dispatched else 0,
                        0,
                        "interrupted",
                        True,
                    )
        except asyncio.CancelledError:
            raise
        except Exception:
            log.error("Reservation recovery failed")
        await asyncio.sleep(30)
