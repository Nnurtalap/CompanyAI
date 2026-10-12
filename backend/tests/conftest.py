"""Integration tests against real PostgreSQL; never truncate an application database."""

import asyncio
import os
import re
import subprocess
import sys
from pathlib import Path
from urllib.parse import urlsplit

import asyncpg
import httpx
import pytest
import pytest_asyncio
from dotenv import load_dotenv

load_dotenv(Path(__file__).resolve().parents[2] / ".env")
from app.config import get_settings  # noqa: E402

original = get_settings().database_url
url = os.getenv("TEST_DATABASE_URL", original.rsplit("/", 1)[0] + "/companyai_test")
name = urlsplit(url).path.lstrip("/")
if not re.fullmatch(r"[a-zA-Z0-9_]+_test", name):
    raise RuntimeError("Test database name MUST end with _test")
os.environ["DATABASE_URL"] = url
os.environ["REDIS_URL"] = os.getenv(
    "TEST_REDIS_URL", get_settings().redis_url.rsplit("/", 1)[0] + "/15"
)
get_settings.cache_clear()
from redis.asyncio import Redis  # noqa: E402
from sqlalchemy import text  # noqa: E402

from app.db import engine  # noqa: E402
from app.main import app  # noqa: E402
from app.models import Base  # noqa: E402


@pytest.fixture(scope="session", autouse=True)
def migrate():
    async def prepare():
        # Creation is the only database-level statement; all application I/O is async.
        connection = await asyncpg.connect(original.replace("postgresql+asyncpg", "postgresql"))
        if not await connection.fetchval("SELECT 1 FROM pg_database WHERE datname=$1", name):
            await connection.execute(f'CREATE DATABASE "{name}"')
        await connection.close()

    asyncio.run(prepare())
    subprocess.run(
        [sys.executable, "-m", "alembic", "upgrade", "head"],
        cwd=Path(__file__).resolve().parents[1],
        check=True,
        env=os.environ.copy(),
    )


@pytest_asyncio.fixture(autouse=True)
async def clean_database(migrate):
    async with engine.begin() as connection:
        tables = ", ".join('"' + table.name + '"' for table in Base.metadata.sorted_tables)
        await connection.execute(text(f"TRUNCATE {tables} RESTART IDENTITY CASCADE"))
    app.state.redis = Redis.from_url(get_settings().redis_url, decode_responses=True)
    await app.state.redis.flushdb()
    yield
    await app.state.redis.aclose()
    await engine.dispose()


@pytest_asyncio.fixture
async def client():
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as client:
        yield client


async def register(client, label="acme"):
    response = await client.post(
        "/api/v1/auth/register",
        json={
            "email": f"admin@{label}.example.com",
            "password": "Secure-Test-Password!",
            "full_name": "Admin",
            "organization_name": label,
            "slug": label,
            "timezone": "Asia/Qyzylorda",
        },
    )
    assert response.status_code == 201, response.text
    data = response.json()
    return data, {"Authorization": "Bearer " + data["access_token"]}


@pytest_asyncio.fixture
async def tenant(client):
    data, headers = await register(client)
    models = (await client.get("/api/v1/models", headers=headers)).json()
    return data, headers, models


async def create_employee(
    client, headers, model_ids=(), limit=100000, email="employee@acme.example.com"
):
    response = await client.post(
        "/api/v1/employees",
        headers=headers,
        json={
            "email": email,
            "full_name": "Employee",
            "monthly_token_limit": limit,
            "model_ids": list(model_ids),
        },
    )
    assert response.status_code == 201, response.text
    invitation = response.json()
    token = invitation["invitation_url"].split("#token=")[1]
    response = await client.post(
        "/api/v1/auth/accept-invite", json={"token": token, "password": "Employee-Password!"}
    )
    assert response.status_code == 200, response.text
    auth = response.json()
    return invitation["employee"], {"Authorization": "Bearer " + auth["access_token"]}, token


async def create_chat(client, headers):
    response = await client.post("/api/v1/chats", headers=headers, json={})
    assert response.status_code == 201
    return response.json()["id"]
