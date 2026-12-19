from uuid import UUID

from fastapi import APIRouter, Depends, Query, Response
from fastapi.responses import StreamingResponse
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.db import get_db
from app.dependencies import current_user, user_rate_limit
from app.models import Chat, Message, User
from app.repositories.resources import own_chat
from app.schemas.contracts import (
    ChatCreate,
    ChatDetail,
    ChatOut,
    ChatPatch,
    GenerateInput,
    GenerateOut,
)
from app.services import chat as service

router = APIRouter(prefix="/chats", tags=["Chats"])


@router.get("", response_model=list[ChatOut])
async def list_chats(
    search: str = Query("", max_length=120),
    page: int = Query(1, ge=1),
    page_size: int = Query(50, ge=1, le=100),
    folder_id: UUID | None = None,
    favorite: bool = False,
    user: User = Depends(current_user),
    db: AsyncSession = Depends(get_db),
):
    filters = []
    if folder_id:
        filters.append(Chat.folder_id == folder_id)
    if favorite:
        filters.append(Chat.is_favorite.is_(True))
    return (
        await db.scalars(
            select(Chat)
            .where(
                Chat.user_id == user.id,
                Chat.organization_id == user.organization_id,
                or_(
                    Chat.title.ilike(f"%{search}%"),
                    select(Message.id)
                    .where(Message.chat_id == Chat.id, Message.content.ilike(f"%{search}%"))
                    .exists(),
                ),
                *filters,
            )
            .order_by(Chat.is_pinned.desc(), Chat.updated_at.desc(), Chat.id)
            .offset((page - 1) * page_size)
            .limit(page_size)
        )
    ).all()


@router.post("", response_model=ChatOut, status_code=201)
async def create(
    data: ChatCreate, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)
):
    return await service.create_chat(db, user, data)


@router.get("/{chat_id}", response_model=ChatDetail)
async def get(
    chat_id: UUID, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)
):
    return await own_chat(db, chat_id, user, (selectinload(Chat.messages),))


@router.patch("/{chat_id}", response_model=ChatOut)
async def rename(
    chat_id: UUID,
    data: ChatPatch,
    user: User = Depends(current_user),
    db: AsyncSession = Depends(get_db),
):
    return await service.rename_chat(db, user, chat_id, data)


@router.delete("/{chat_id}", status_code=204)
async def delete(
    chat_id: UUID, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)
):
    await service.delete_chat(db, user, chat_id)
    return Response(status_code=204)


@router.post(
    "/{chat_id}/messages", response_model=GenerateOut, dependencies=[Depends(user_rate_limit)]
)
async def generate(
    chat_id: UUID,
    data: GenerateInput,
    user: User = Depends(current_user),
    db: AsyncSession = Depends(get_db),
):
    return await service.generate_response(await service.prepare(db, user, chat_id, data))


@router.post(
    "/{chat_id}/stream",
    responses={200: {"content": {"text/event-stream": {}}}},
    dependencies=[Depends(user_rate_limit)],
)
async def stream(
    chat_id: UUID,
    data: GenerateInput,
    user: User = Depends(current_user),
    db: AsyncSession = Depends(get_db),
):
    prepared = await service.prepare(db, user, chat_id, data)
    return StreamingResponse(
        service.stream_response(prepared),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no"},
    )
