from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Chat


async def tenant_resource(
    db: AsyncSession, entity, resource_id: UUID, organization_id: UUID, options=()
):
    query = (
        select(entity)
        .where(entity.id == resource_id, entity.organization_id == organization_id)
        .options(*options)
    )
    result = await db.scalar(query)
    if result is None:
        raise HTTPException(404, "Ресурс не найден")
    return result


async def own_chat(db: AsyncSession, chat_id: UUID, user, options=()):
    chat = await db.scalar(
        select(Chat)
        .where(
            Chat.id == chat_id,
            Chat.user_id == user.id,
            Chat.organization_id == user.organization_id,
        )
        .options(*options)
    )
    if chat is None:
        raise HTTPException(404, "Диалог не найден")
    return chat
