import asyncio
from uuid import UUID, uuid4

import pytest
from conftest import create_chat, create_employee, register
from fastapi import HTTPException
from sqlalchemy import select

from app.db import Session
from app.llm.base import ProviderError
from app.llm.providers import MockProvider, validate_base
from app.models import Credential, Usage, User
from app.schemas.contracts import GenerateInput
from app.security.crypto import decrypt
from app.services.chat import execute, prepare
from app.services.quotas import period_bounds, settle


def body(model_id, **extra):
    return {
        "model_id": model_id,
        "content": "Hello",
        "max_output_tokens": 32,
        "idempotency_key": str(uuid4()),
        **extra,
    }


async def test_registration_and_encrypted_keys(client, tenant):
    data, headers, models = tenant
    assert data["user"]["role"] == "admin"
    assert len(models) == 2
    response = await client.get("/api/v1/providers", headers=headers)
    assert "encrypted_api_key" not in response.text and "api_key" not in response.text
    async with Session() as db:
        credential = await db.scalar(select(Credential))
        assert credential.encrypted_api_key and credential.encrypted_api_key != ""
        assert decrypt(credential.encrypted_api_key) == ""
        user = await db.scalar(select(User))
        assert user.hashed_password.startswith("$argon2")


async def test_login_and_wrong_password(client, tenant):
    r = await client.post(
        "/api/v1/auth/login",
        json={"email": "admin@acme.example.com", "password": "Secure-Test-Password!"},
    )
    assert r.status_code == 200
    assert "HttpOnly" in r.headers["set-cookie"]
    assert (
        await client.post(
            "/api/v1/auth/login", json={"email": "admin@acme.example.com", "password": "wrong"}
        )
    ).status_code == 401


async def test_employee_invite_and_rbac(client, tenant):
    _, admin, models = tenant
    employee, headers, invitation = await create_employee(client, admin, [models[0]["id"]])
    assert employee["role"] == "employee"
    for url in ["/employees", "/providers", "/models", "/analytics/overview"]:
        assert (await client.get("/api/v1" + url, headers=headers)).status_code == 403
    assert (
        await client.post(
            "/api/v1/auth/accept-invite",
            json={"token": invitation, "password": "Another-Password!"},
        )
    ).status_code == 400
    assert len((await client.get("/api/v1/models/available", headers=headers)).json()) == 1


async def test_tenant_isolation(client, tenant):
    data, admin, models = tenant
    chat = await create_chat(client, admin)
    _, other = await register(client, "other")
    assert (
        await client.get(f"/api/v1/employees/{data['user']['id']}", headers=other)
    ).status_code == 404
    assert (await client.get(f"/api/v1/chats/{chat}", headers=other)).status_code == 404
    assert (
        await client.patch(
            f"/api/v1/models/{models[0]['id']}", headers=other, json={"is_enabled": False}
        )
    ).status_code == 404
    p = (await client.get("/api/v1/providers", headers=admin)).json()[0]
    assert (
        await client.post(f"/api/v1/providers/{p['id']}/test", headers=other)
    ).status_code == 404
    assert (
        await client.patch(
            f"/api/v1/employees/{data['user']['id']}/model-access",
            headers=admin,
            json={
                "model_ids": [(await client.get("/api/v1/models", headers=other)).json()[0]["id"]]
            },
        )
    ).status_code == 403


async def test_forbidden_model_direct_request(client, tenant):
    _, admin, models = tenant
    _, employee, _ = await create_employee(client, admin, [models[0]["id"]])
    chat = await create_chat(client, employee)
    assert (
        await client.post(
            f"/api/v1/chats/{chat}/messages", headers=employee, json=body(models[1]["id"])
        )
    ).status_code == 403


async def test_mock_chat_history_and_usage(client, tenant):
    _, headers, models = tenant
    chat = await create_chat(client, headers)
    response = await client.post(
        f"/api/v1/chats/{chat}/messages",
        headers=headers,
        json=body(models[0]["id"], max_output_tokens=128),
    )
    assert response.status_code == 200, response.text
    usage = response.json()["usage"]
    assert usage["total_tokens"] == usage["input_tokens"] + usage["output_tokens"]
    assert usage["output_tokens"] <= 128 and usage["total_tokens"] > 0
    assert usage["is_estimated"] is False
    messages = (await client.get(f"/api/v1/chats/{chat}", headers=headers)).json()["messages"]
    assert [m["role"] for m in messages] == ["user", "assistant"]
    assert "демонстрацион" in messages[1]["content"].lower()
    quota = (await client.get("/api/v1/quotas/me", headers=headers)).json()
    assert quota["used_tokens"] == usage["total_tokens"] and quota["reserved_tokens"] == 0
    analytics = (await client.get("/api/v1/analytics/overview", headers=headers)).json()
    assert analytics["requests"] == 1 and analytics["tokens"] == usage["total_tokens"]


async def test_quota_exhausted(client, tenant):
    data, headers, models = tenant
    assert (
        await client.put(
            f"/api/v1/employees/{data['user']['id']}/quota",
            headers=headers,
            json={"monthly_token_limit": 1},
        )
    ).status_code == 200
    chat = await create_chat(client, headers)
    assert (
        await client.post(
            f"/api/v1/chats/{chat}/messages", headers=headers, json=body(models[0]["id"])
        )
    ).status_code == 429
    assert (await client.get(f"/api/v1/chats/{chat}", headers=headers)).json()["messages"] == []


async def test_concurrent_reservations_cannot_exceed_quota(client, tenant):
    data, headers, models = tenant
    await client.put(
        f"/api/v1/employees/{data['user']['id']}/quota",
        headers=headers,
        json={"monthly_token_limit": 100},
    )
    chats = [await create_chat(client, headers) for _ in range(6)]

    async def attempt(chat):
        async with Session() as db:
            user = await db.get(User, UUID(data["user"]["id"]))
            try:
                return await prepare(
                    db, user, UUID(chat), GenerateInput.model_validate(body(models[0]["id"]))
                )
            except HTTPException as exc:
                assert exc.status_code == 429
                return None

    results = await asyncio.gather(*(attempt(c) for c in chats))
    reservations = [r for r in results if r]
    assert len(reservations) >= 1
    assert len(reservations) < 6
    assert sum(r.reserved for r in reservations) <= 100
    quota = (await client.get("/api/v1/quotas/me", headers=headers)).json()
    assert quota["reserved_tokens"] == sum(r.reserved for r in reservations)
    for reserved in reservations:
        async with Session() as db:
            await settle(db, reserved.usage_id, 0, 0, "failed", False)


async def test_error_releases_confirmed_rejected_reservation(client, tenant, monkeypatch):
    data, headers, models = tenant
    chat = await create_chat(client, headers)

    async def broken(self, *args):
        raise ProviderError("invalid_key", "Rejected", rejected=True)
        yield

    monkeypatch.setattr(MockProvider, "stream", broken)
    r = await client.post(
        f"/api/v1/chats/{chat}/messages", headers=headers, json=body(models[0]["id"])
    )
    assert r.status_code == 502
    quota = (await client.get("/api/v1/quotas/me", headers=headers)).json()
    assert quota["reserved_tokens"] == 0 and quota["used_tokens"] == 0


async def test_unknown_failure_charges_estimate(client, tenant, monkeypatch):
    _, headers, models = tenant

    async def broken(self, *args):
        raise TimeoutError()
        yield

    monkeypatch.setattr(MockProvider, "stream", broken)
    chat = await create_chat(client, headers)
    r = await client.post(
        f"/api/v1/chats/{chat}/messages", headers=headers, json=body(models[0]["id"])
    )
    assert r.status_code == 502
    usage = (await client.get("/api/v1/usage/me", headers=headers)).json()[0]
    assert usage["is_estimated"] and usage["total_tokens"] > 0
    assert (await client.get("/api/v1/quotas/me", headers=headers)).json()["reserved_tokens"] == 0


async def test_usage_settlement_is_idempotent(client, tenant):
    data, headers, models = tenant
    chat = await create_chat(client, headers)
    async with Session() as db:
        user = await db.get(User, UUID(data["user"]["id"]))
        prepared = await prepare(
            db, user, UUID(chat), GenerateInput.model_validate(body(models[0]["id"]))
        )

    async def finalize():
        async with Session() as db:
            await settle(db, prepared.usage_id, 5, 7, "completed", False)

    await asyncio.gather(finalize(), finalize(), finalize())
    quota = (await client.get("/api/v1/quotas/me", headers=headers)).json()
    assert quota["used_tokens"] == 12 and quota["reserved_tokens"] == 0


async def test_employee_cannot_read_another_chat(client, tenant):
    _, admin, models = tenant
    _, first, _ = await create_employee(client, admin, [models[0]["id"]])
    _, second, _ = await create_employee(
        client, admin, [models[0]["id"]], email="second@acme.example.com"
    )
    chat = await create_chat(client, first)
    for headers in [second, admin]:
        assert (await client.get(f"/api/v1/chats/{chat}", headers=headers)).status_code == 404


async def test_sse_contract_and_idempotency(client, tenant):
    _, headers, models = tenant
    chat = await create_chat(client, headers)
    payload = body(models[0]["id"])
    r = await client.post(f"/api/v1/chats/{chat}/stream", headers=headers, json=payload)
    assert r.status_code == 200
    for event in ["start", "delta", "usage", "done"]:
        assert f"event: {event}\n" in r.text
    assert (
        await client.post(f"/api/v1/chats/{chat}/stream", headers=headers, json=payload)
    ).status_code == 409
    assert len((await client.get(f"/api/v1/chats/{chat}", headers=headers)).json()["messages"]) == 2


async def test_refresh_csrf_logout_and_revocation(client, tenant):
    _, headers, _ = tenant
    assert (await client.post("/api/v1/auth/refresh")).status_code == 403
    csrf = client.cookies.get("csrf_token")
    refresh_headers = {"Origin": "http://localhost:3000", "X-CSRF-Token": csrf}
    r = await client.post("/api/v1/auth/refresh", headers=refresh_headers)
    assert r.status_code == 200
    access = {"Authorization": "Bearer " + r.json()["access_token"]}
    r = await client.post(
        "/api/v1/auth/logout",
        headers={
            "Origin": "http://localhost:3000",
            "X-CSRF-Token": client.cookies.get("csrf_token"),
        },
    )
    assert r.status_code == 204
    assert (await client.get("/api/v1/auth/me", headers=access)).status_code == 401
    assert (await client.get("/api/v1/auth/me", headers=headers)).status_code == 401


async def test_blocked_employee_loses_existing_session(client, tenant):
    _, admin, models = tenant
    employee, headers, _ = await create_employee(client, admin, [models[0]["id"]])
    assert (
        await client.patch(
            f"/api/v1/employees/{employee['id']}/status", headers=admin, json={"is_active": False}
        )
    ).status_code == 200
    assert (await client.get("/api/v1/auth/me", headers=headers)).status_code == 401


@pytest.mark.parametrize(
    "base",
    [
        "http://127.0.0.1/v1",
        "https://169.254.169.254/v1",
        "https://api.openai.com.evil.example/v1",
        "https://evil@api.openai.com/v1",
        "https://api.openai.com/v1?target=http://localhost",
        "https://api.openai.com/v1/../../admin",
    ],
)
def test_ssrf_rejected(base):
    with pytest.raises(ValueError):
        validate_base("openai", base)


async def test_last_admin_guard(client, tenant):
    data, headers, _ = tenant
    assert (
        await client.patch(
            f"/api/v1/employees/{data['user']['id']}/status",
            headers=headers,
            json={"is_active": False},
        )
    ).status_code == 409


def test_calendar_timezone():
    from datetime import UTC, datetime

    start, end = period_bounds("Asia/Qyzylorda", datetime(2026, 10, 1, 0, 0, tzinfo=UTC))
    assert start == datetime(2026, 9, 30, 19, 0, tzinfo=UTC)
    assert end == datetime(2026, 10, 31, 19, 0, tzinfo=UTC)


async def test_cancelled_generation_settles(client, tenant):
    data, headers, models = tenant
    chat = await create_chat(client, headers)
    async with Session() as db:
        user = await db.get(User, UUID(data["user"]["id"]))
        prepared = await prepare(
            db, user, UUID(chat), GenerateInput.model_validate(body(models[0]["id"]))
        )

    started = asyncio.Event()

    async def consume():
        from contextlib import aclosing

        async with aclosing(execute(prepared)) as execution:
            async for name, _ in execution:
                if name == "delta":
                    started.set()
                    await asyncio.sleep(3600)

    task = asyncio.create_task(consume())
    await asyncio.wait_for(started.wait(), timeout=10)
    task.cancel()
    with pytest.raises(asyncio.CancelledError):
        await task
    quota = (await client.get("/api/v1/quotas/me", headers=headers)).json()
    assert quota["reserved_tokens"] == 0 and quota["used_tokens"] > 0
    async with Session() as db:
        usage = await db.get(Usage, prepared.usage_id)
        assert usage.status == "cancelled" and usage.is_estimated


async def test_stale_identity_is_refreshed_before_reserving(client, tenant):
    data, headers, models = tenant
    chat = await create_chat(client, headers)
    async with Session() as stale_db:
        user = await stale_db.get(User, UUID(data["user"]["id"]))
        assert user.monthly_token_limit > 1
        async with Session() as updater:
            other = await updater.get(User, user.id)
            other.monthly_token_limit = 1
            await updater.commit()
        with pytest.raises(HTTPException) as exc:
            await prepare(
                stale_db, user, UUID(chat), GenerateInput.model_validate(body(models[0]["id"]))
            )
        assert exc.value.status_code == 429


async def test_organization_disabled_model_is_forbidden(client, tenant):
    _, headers, models = tenant
    chat = await create_chat(client, headers)
    await client.patch(
        "/api/v1/models/" + models[0]["id"], headers=headers, json={"is_enabled": False}
    )
    assert (
        await client.post(
            "/api/v1/chats/" + chat + "/messages", headers=headers, json=body(models[0]["id"])
        )
    ).status_code == 403


async def test_body_size_limit(client):
    response = await client.post(
        "/api/v1/auth/login", content=b"x" * 70000, headers={"Content-Type": "application/json"}
    )
    assert response.status_code == 413


@pytest.mark.parametrize("failure", ["timeout", "empty", "success"])
async def test_regenerate_preserves_last_complete_answer(client, tenant, monkeypatch, failure):
    from app.llm.base import LLMEvent

    _, headers, models = tenant
    chat_id = await create_chat(client, headers)
    url = f"/api/v1/chats/{chat_id}"
    original = await client.post(url + "/messages", headers=headers, json=body(models[0]["id"]))
    assert original.status_code == 200

    async def replacement(self, *args):
        if failure == "timeout":
            yield LLMEvent(text="partial")
            raise TimeoutError
        yield LLMEvent(text="new answer" if failure == "success" else "")
        yield LLMEvent(input_tokens=1, output_tokens=2, exact=True)

    monkeypatch.setattr(MockProvider, "stream", replacement)
    result = await client.post(
        url + "/messages", headers=headers, json=body(models[0]["id"], content="", regenerate=True)
    )
    assert result.status_code == (200 if failure == "success" else 502)
    messages = (await client.get(url, headers=headers)).json()["messages"]
    assert len(messages) == 2
    assert messages[-1]["content"] == (
        "new answer" if failure == "success" else original.json()["content"]
    )


async def test_model_report_scope_cost_and_latency(client, tenant):
    from sqlalchemy import update

    _, headers, models = tenant
    url = "/api/v1/analytics/model-report"
    chat_id = await create_chat(client, headers)
    for _ in range(2):
        r = await client.post(
            f"/api/v1/chats/{chat_id}/messages", headers=headers, json=body(models[0]["id"])
        )
        assert r.status_code == 200
        assert r.json()["usage"]["duration_ms"] >= 0
    assert (await client.get(url, headers=headers)).json()["rows"] == []
    assert (await client.get(url + "?demo=true", headers=headers)).json()["rows"][0][
        "requests"
    ] == 2
    async with Session() as db:
        await db.execute(update(Usage).values(model_label="ollama/pilot", duration_ms=240))
        await db.execute(
            update(Usage)
            .where(Usage.id == UUID(r.json()["usage"]["id"]))
            .values(status="failed", estimated_cost=None, duration_ms=5000, is_estimated=True)
        )
        await db.commit()
    row = (await client.get(url, headers=headers)).json()["rows"][0]
    assert row["completed"] == row["errors"] == row["missing_prices"] == 1
    assert row["p50_ms"] == row["p95_ms"] == 240
    assert row["estimated_tokens_requests"] == 1
    _, employee, _ = await create_employee(client, headers)
    assert (await client.get(url, headers=employee)).status_code == 403
    _, other = await register(client, "another-team")
    assert (await client.get(url, headers=other)).json()["rows"] == []


async def test_provider_self_access_is_opt_in_and_idempotent(client, tenant):
    _, headers, _ = tenant
    created = await client.post("/api/v1/providers", headers=headers, json={"provider": "mock"})
    assert created.status_code == 201
    endpoint = "/api/v1/providers/" + created.json()["id"] + "/models"
    data = [{"model_identifier": "mock-standard", "display_name": "New deployment"}]
    assert (await client.post(endpoint, headers=headers, json=data)).status_code == 204
    available = "/api/v1/models/available"
    assert len((await client.get(available, headers=headers)).json()) == 2
    for _ in range(2):
        response = await client.post(endpoint + "?grant_self=true", headers=headers, json=data)
        assert response.status_code == 204
    assert len((await client.get(available, headers=headers)).json()) == 3
    _, employee, _ = await create_employee(client, headers)
    assert (
        await client.post(endpoint + "?grant_self=true", headers=employee, json=data)
    ).status_code == 403
    assert (await client.get(available, headers=employee)).json() == []


async def test_refresh_rate_limit_is_per_signed_session(client, tenant):
    async def refresh():
        return await client.post(
            "/api/v1/auth/refresh",
            headers={
                "Origin": "http://localhost:3000",
                "X-CSRF-Token": client.cookies.get("csrf_token"),
            },
        )

    for _ in range(30):
        assert (await refresh()).status_code == 200
    assert (await refresh()).status_code == 429
    await register(client, "another-session")
    assert (await refresh()).status_code == 200


async def test_chat_rate_limit_is_per_user_across_dialogs(client, tenant):
    _, headers, _ = tenant
    _, other, _ = await create_employee(client, headers)

    async def forbidden_model(auth):
        return await client.post(
            f"/api/v1/chats/{uuid4()}/messages", headers=auth, json=body(str(uuid4()))
        )

    for _ in range(30):
        assert (await forbidden_model(headers)).status_code == 403
    assert (await forbidden_model(headers)).status_code == 429
    assert (await forbidden_model(other)).status_code == 403
