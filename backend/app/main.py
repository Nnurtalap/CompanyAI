import asyncio
import contextlib
import logging
from contextlib import asynccontextmanager

import httpx
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from redis.asyncio import Redis
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError

from app.api import analytics, auth, chats, employees, features, organization, providers
from app.config import get_settings
from app.db import Session, engine
from app.llm.base import ProviderError
from app.services.chat import reap_reservations

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
# httpx INFO logs include URL. Keep them disabled for secret-safe upstream calls.
logging.getLogger("httpx").setLevel(logging.WARNING)
settings = get_settings()


@asynccontextmanager
async def lifespan(app: FastAPI):
    app.state.redis = Redis.from_url(settings.redis_url, decode_responses=True)
    task = asyncio.create_task(reap_reservations())
    yield
    task.cancel()
    with contextlib.suppress(asyncio.CancelledError):
        await task
    await app.state.redis.aclose()
    await engine.dispose()


app = FastAPI(title="CompanyAI", version="0.1.0", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=[settings.frontend_origin],
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
    allow_headers=["Authorization", "Content-Type", "X-CSRF-Token"],
)


class BodyLimitMiddleware:
    def __init__(self, app, limit: int):
        self.app, self.limit = app, limit

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        size = 0
        limit = (
            settings.document_body_limit
            if scope.get("path", "").startswith("/api/v1/documents")
            else self.limit
        )

        async def limited_receive():
            nonlocal size
            message = await receive()
            size += len(message.get("body", b""))
            if size > limit:
                from starlette.exceptions import HTTPException

                raise HTTPException(413, "Превышен размер запроса")
            return message

        await self.app(scope, limited_receive, send)


app.add_middleware(BodyLimitMiddleware, limit=settings.request_body_limit)


@app.exception_handler(IntegrityError)
async def integrity(request: Request, exc: IntegrityError):
    return JSONResponse(
        status_code=409, content={"detail": "Данные конфликтуют с существующей записью"}
    )


@app.exception_handler(ProviderError)
async def upstream(request: Request, exc: ProviderError):
    status = 429 if exc.code == "provider_rate_limit" else 502
    return JSONResponse(status_code=status, content={"detail": exc.message, "code": exc.code})


@app.exception_handler(httpx.HTTPError)
async def connection(request: Request, exc: httpx.HTTPError):
    return JSONResponse(status_code=502, content={"detail": "Не удалось подключиться к провайдеру"})


for router in [
    auth.router,
    organization.router,
    employees.router,
    providers.router,
    chats.router,
    analytics.router,
    features.router,
]:
    app.include_router(router, prefix="/api/v1")


@app.get("/health", tags=["Health"])
async def health():
    try:
        async with Session() as db:
            await db.execute(text("SELECT 1"))
        await app.state.redis.ping()
    except Exception:
        return JSONResponse(status_code=503, content={"status": "unavailable"})
    return {"status": "ok"}
