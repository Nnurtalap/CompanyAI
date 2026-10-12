import asyncio
import io
from decimal import Decimal
from uuid import UUID, uuid4

import pytest
from conftest import create_chat, create_employee, register
from fastapi import HTTPException
from sqlalchemy import select

from app.db import Session
from app.document_parser import extract
from app.llm.base import LLMEvent, ProviderError
from app.llm.providers import MockProvider
from app.models import (
    AvailableModel,
    Organization,
    PasswordReset,
    Usage,
    User,
)
from app.schemas.contracts import GenerateInput
from app.services.catalog import capability
from app.services.chat import prepare
from app.services.quotas import settle


def body(model, **extra):
    return {
        "model_id": model,
        "content": "Премия",
        "max_output_tokens": 32,
        "idempotency_key": str(uuid4()),
        **extra,
    }


async def upload(client, headers, text="Премия сотруднику составляет 4200 тенге.", **data):
    r = await client.post(
        "/api/v1/documents",
        headers=headers,
        files={"file": ("policy.txt", text.encode(), "text/plain")},
        data={"kind": "knowledge", **data},
    )
    assert r.status_code == 201, r.text
    return r.json()


async def test_atomic_settings_rollback_and_audit(client, tenant):
    auth, headers, models = tenant
    uid = auth["user"]["id"]
    r = await client.put(
        f"/api/v1/employees/{uid}/settings",
        headers=headers,
        json={"full_name": "Changed", "monthly_token_limit": 50, "model_ids": [str(uuid4())]},
    )
    assert r.status_code == 403
    after = (await client.get(f"/api/v1/employees/{uid}", headers=headers)).json()
    assert after["full_name"] == "Admin" and after["monthly_token_limit"] == 1000000
    assert len(after["model_ids"]) == 2
    assert (await client.get("/api/v1/audit", headers=headers)).json()["total"] == 0
    r = await client.put(
        f"/api/v1/employees/{uid}/settings",
        headers=headers,
        json={
            "full_name": "Updated",
            "monthly_token_limit": 500,
            "model_ids": [models[0]["id"]],
            "monthly_budget": "1.50",
        },
    )
    assert r.status_code == 204
    after = (await client.get(f"/api/v1/employees/{uid}", headers=headers)).json()
    assert after["monthly_token_limit"] == 500 and after["model_ids"] == [models[0]["id"]]
    assert Decimal(after["monthly_budget"]) == Decimal("1.50")
    event = (await client.get("/api/v1/audit", headers=headers)).json()["items"][0]
    assert event["action"] == "employee.settings" and event["details"]["before"]["limit"] == 1000000


@pytest.mark.parametrize(
    "identifier,compatible",
    [
        ("gpt-4o-mini", True),
        ("gpt-4o-mini-tts", False),
        ("text-embedding-3-small", False),
        ("gpt-image-1", False),
        ("o3-deep-research", False),
    ],
)
async def test_catalog_compatibility(identifier, compatible):
    assert capability("openai", identifier)["chat_compatible"] == compatible


async def test_provider_check_persists_failure_and_success(client, tenant, monkeypatch):
    _, headers, _ = tenant
    pid = (await client.get("/api/v1/providers", headers=headers)).json()[0]["id"]
    r = await client.post(f"/api/v1/providers/{pid}/test", headers=headers)
    assert r.status_code == 200 and all(m["chat_compatible"] for m in r.json()["catalog"])
    provider = (await client.get("/api/v1/providers", headers=headers)).json()[0]
    assert provider["check_ok"] is True and provider["last_checked_at"]

    async def broken(self):
        raise ProviderError("invalid_key", "Провайдер отклонил API-ключ")

    monkeypatch.setattr(MockProvider, "get_available_models", broken)
    assert (await client.post(f"/api/v1/providers/{pid}/test", headers=headers)).status_code == 502
    provider = (await client.get("/api/v1/providers", headers=headers)).json()[0]
    assert (
        provider["check_ok"] is False and provider["check_message"] == "Провайдер отклонил API-ключ"
    )


async def test_attachment_privacy_and_wrong_chat(client, tenant):
    _, admin, models = tenant
    _, employee, _ = await create_employee(client, admin, [models[0]["id"]])
    chat = await create_chat(client, employee)
    doc = await upload(client, employee, kind="attachment", chat_id=chat)
    _, other = await register(client, "other")
    for denied in [admin, other]:
        assert (
            await client.get("/api/v1/documents/" + doc["id"], headers=denied)
        ).status_code == 404
        assert (
            await client.delete("/api/v1/documents/" + doc["id"], headers=denied)
        ).status_code == 404
    assert (await client.get("/api/v1/documents/" + doc["id"], headers=employee)).status_code == 200
    wrong = await create_chat(client, employee)
    r = await client.post(
        f"/api/v1/chats/{wrong}/messages",
        headers=employee,
        json=body(models[0]["id"], document_ids=[doc["id"]]),
    )
    assert r.status_code == 403
    r = await client.post(
        f"/api/v1/chats/{chat}/messages",
        headers=employee,
        json=body(models[0]["id"], document_ids=[doc["id"]]),
    )
    assert r.status_code == 200, r.text
    messages = (await client.get(f"/api/v1/chats/{chat}", headers=employee)).json()["messages"]
    assert messages[-1]["sources"][0]["document_id"] == doc["id"]


async def test_knowledge_permissions_retrieval_and_versions(client, tenant, monkeypatch):
    _, admin, models = tenant
    dep = (
        await client.post(
            "/api/v1/departments",
            headers=admin,
            json={"name": "Finance", "model_ids": [models[0]["id"]]},
        )
    ).json()["id"]
    private = await upload(
        client, admin, text="Премия руководителя секретная: 99999 тенге.", department_id=dep
    )
    public = await upload(client, admin)
    emp, employee, _ = await create_employee(client, admin, [models[0]["id"]])
    assert len((await client.get("/api/v1/documents", headers=employee)).json()) == 1
    assert (
        await client.get("/api/v1/documents/" + private["id"], headers=employee)
    ).status_code == 404
    assert (
        await client.post(
            "/api/v1/documents",
            headers=employee,
            files={"file": ("bad.txt", b"test")},
            data={"kind": "knowledge"},
        )
    ).status_code == 403
    seen = []

    async def capture(self, model, messages, maximum, temperature):
        seen.append(messages)
        yield LLMEvent(
            text="Премия составляет 4200 тенге [1].", input_tokens=10, output_tokens=5, exact=True
        )

    monkeypatch.setattr(MockProvider, "stream", capture)
    chat = await create_chat(client, employee)
    r = await client.post(
        f"/api/v1/chats/{chat}/messages",
        headers=employee,
        json=body(models[0]["id"], use_knowledge=True),
    )
    assert r.status_code == 200, r.text
    assert "4200" in seen[-1][0]["content"] and "99999" not in seen[-1][0]["content"]
    old = (await client.get(f"/api/v1/chats/{chat}", headers=employee)).json()["messages"][-1][
        "sources"
    ][0]
    assert old["version"] == 1
    r = await client.put(
        "/api/v1/documents/" + public["id"],
        headers=admin,
        files={"file": ("policy.txt", "Премия сотруднику 5000 тенге.".encode())},
    )
    assert r.status_code == 200 and r.json()["version"] == 2
    r = await client.post(
        f"/api/v1/chats/{chat}/messages",
        headers=employee,
        json=body(models[0]["id"], use_knowledge=True),
    )
    assert r.status_code == 200, r.text
    messages = (await client.get(f"/api/v1/chats/{chat}", headers=employee)).json()["messages"]
    assert messages[-1]["sources"][0]["version"] == 2 and messages[1]["sources"][0]["version"] == 1
    assert "5000" in seen[-1][0]["content"] and "4200" in messages[1]["sources"][0]["excerpt"]
    assert (
        await client.patch(
            f"/api/v1/employees/{emp['id']}", headers=admin, json={"department_id": dep}
        )
    ).status_code == 200
    assert len((await client.get("/api/v1/documents", headers=employee)).json()) == 2


async def test_department_grants_and_assistant_instructions(client, tenant, monkeypatch):
    _, admin, models = tenant
    dep = (
        await client.post(
            "/api/v1/departments",
            headers=admin,
            json={"name": "Support", "model_ids": [models[0]["id"]]},
        )
    ).json()["id"]
    emp, employee, _ = await create_employee(client, admin)
    await client.patch(f"/api/v1/employees/{emp['id']}", headers=admin, json={"department_id": dep})
    assert len((await client.get("/api/v1/models/available", headers=employee)).json()) == 1
    assert len((await client.get("/api/v1/assistants", headers=admin)).json()) == 4
    aid = (
        await client.post(
            "/api/v1/assistants",
            headers=admin,
            json={
                "name": "Policy",
                "instructions": "SERVER_ASSISTANT_INSTRUCTION",
                "model_id": models[0]["id"],
                "department_id": dep,
            },
        )
    ).json()["id"]
    seen = []

    async def capture(self, model, messages, maximum, temperature):
        seen.append(messages)
        yield LLMEvent(text="Done", input_tokens=2, output_tokens=1, exact=True)

    monkeypatch.setattr(MockProvider, "stream", capture)
    r = await client.post("/api/v1/chats", headers=employee, json={"assistant_id": aid})
    assert r.status_code == 201, r.text
    chat = r.json()["id"]
    r = await client.post(
        f"/api/v1/chats/{chat}/messages",
        headers=employee,
        json=body(models[0]["id"], system_prompt="OVERRIDE"),
    )
    assert r.status_code == 200, r.text
    assert seen[0][0]["content"] == "SERVER_ASSISTANT_INSTRUCTION"
    await client.patch(
        f"/api/v1/employees/{emp['id']}", headers=admin, json={"department_id": None}
    )
    assert (
        await client.post(
            f"/api/v1/chats/{chat}/messages", headers=employee, json=body(models[0]["id"])
        )
    ).status_code == 403
    assert (
        await client.post(
            "/api/v1/assistants", headers=employee, json={"name": "Bad", "instructions": "x"}
        )
    ).status_code == 403


async def test_folders_full_message_search_favorites_and_ownership(client, tenant):
    _, admin, models = tenant
    chat = await create_chat(client, admin)
    await client.post(
        f"/api/v1/chats/{chat}/messages",
        headers=admin,
        json=body(models[0]["id"], content="UNIQUE_MESSAGE_TEXT"),
    )
    folder = (await client.post("/api/v1/folders", headers=admin, json={"name": "Reports"})).json()[
        "id"
    ]
    assert (
        await client.patch(
            f"/api/v1/chats/{chat}",
            headers=admin,
            json={
                "title": "Unrelated title",
                "folder_id": folder,
                "is_favorite": True,
                "is_pinned": True,
            },
        )
    ).status_code == 200
    rows = (
        await client.get(
            "/api/v1/chats?search=UNIQUE_MESSAGE_TEXT&favorite=true&folder_id=" + folder,
            headers=admin,
        )
    ).json()
    assert len(rows) == 1 and rows[0]["is_pinned"]
    _, employee, _ = await create_employee(client, admin)
    theirs = await create_chat(client, employee)
    assert (
        await client.patch(f"/api/v1/chats/{theirs}", headers=employee, json={"folder_id": folder})
    ).status_code == 404
    assert (await client.delete("/api/v1/folders/" + folder, headers=employee)).status_code == 404
    assert (await client.delete("/api/v1/folders/" + folder, headers=admin)).status_code == 204
    assert (await client.get(f"/api/v1/chats/{chat}", headers=admin)).json()["folder_id"] is None


async def test_budget_reservations_serialized_across_employees_and_price_snapshot(client, tenant):
    auth, admin, models = tenant
    model_id = models[0]["id"]
    await client.patch(
        "/api/v1/models/" + model_id,
        headers=admin,
        json={"input_price": "100", "output_price": "100"},
    )
    assert (
        await client.put(
            "/api/v1/budgets/organization", headers=admin, json={"monthly_budget": "0.010"}
        )
    ).status_code == 204
    emp, employee, _ = await create_employee(client, admin, [model_id])
    user_ids = [auth["user"]["id"], emp["id"]]
    chats = [await create_chat(client, admin), await create_chat(client, employee)]

    async def attempt(i):
        async with Session() as db:
            user = await db.get(User, UUID(user_ids[i]))
            try:
                return await prepare(
                    db, user, UUID(chats[i]), GenerateInput.model_validate(body(model_id))
                )
            except HTTPException as exc:
                assert exc.status_code == 429
                return None

    results = await asyncio.gather(attempt(0), attempt(1))
    accepted = [r for r in results if r]
    assert len(accepted) == 1
    budgets = (await client.get("/api/v1/budgets", headers=admin)).json()
    assert Decimal(str(budgets["items"][0]["reserved"])) <= Decimal("0.010")
    await client.patch(
        "/api/v1/models/" + model_id,
        headers=admin,
        json={"input_price": "900", "output_price": "900"},
    )
    async with Session() as db:
        usage = await settle(db, accepted[0].usage_id, 5, 7, "completed", False, duration_ms=123)
        assert usage.estimated_cost == Decimal("0.0012") and usage.duration_ms == 123
    budgets = (await client.get("/api/v1/budgets", headers=admin)).json()
    assert Decimal(str(budgets["items"][0]["reserved"])) == 0
    assert Decimal(str(budgets["items"][0]["used"])) == Decimal("0.0012")


async def test_budgets_require_prices_and_alerts_deduplicate(client, tenant):
    auth, admin, models = tenant
    mid = models[0]["id"]
    await client.patch(
        "/api/v1/models/" + mid, headers=admin, json={"input_price": None, "output_price": None}
    )
    await client.put("/api/v1/budgets/organization", headers=admin, json={"monthly_budget": "1"})
    chat = await create_chat(client, admin)
    assert (
        await client.post(f"/api/v1/chats/{chat}/messages", headers=admin, json=body(mid))
    ).status_code == 409
    async with Session() as db:
        org = await db.get(Organization, UUID(auth["user"]["organization_id"]))
        org.monthly_budget = Decimal("0.001")
        model = await db.get(AvailableModel, UUID(mid))
        model.input_price = model.output_price = Decimal("1")
        await db.commit()
    async with Session() as db:
        user = await db.get(User, UUID(auth["user"]["id"]))
        prepared = await prepare(db, user, UUID(chat), GenerateInput.model_validate(body(mid)))
    for _ in range(2):
        async with Session() as db:
            await settle(db, prepared.usage_id, 800, 0, "completed", False)
    notices = (await client.get("/api/v1/notifications", headers=admin)).json()
    assert notices["unread"] == 1 and len(notices["items"]) == 1
    nid = notices["items"][0]["id"]
    _, other = await register(client, "other")
    assert (await client.patch("/api/v1/notifications/" + nid, headers=other)).status_code == 404
    assert (await client.patch("/api/v1/notifications/" + nid, headers=admin)).status_code == 204


async def test_reset_password_one_time_and_session_revocation(client, tenant, monkeypatch):
    _, headers, _ = tenant
    from app.config import get_settings

    settings = get_settings()
    monkeypatch.setattr(settings, "smtp_host", "test-mail")
    captured = []

    async def send(recipient, subject, body):
        captured.append(body)
        return True, "Sent"

    monkeypatch.setattr("app.services.mail.send_mail", send)
    r = await client.post("/api/v1/auth/forgot-password", json={"email": "admin@acme.example.com"})
    assert r.status_code == 202 and "token" not in r.text
    token = captured[0].split("#token=")[1].strip()
    async with Session() as db:
        row = await db.scalar(select(PasswordReset))
        assert row.token_hash != token
    r = await client.post(
        "/api/v1/auth/reset-password", json={"token": token, "password": "New-Password-For-Tests!"}
    )
    assert r.status_code == 204
    assert (await client.get("/api/v1/auth/me", headers=headers)).status_code == 401
    assert (
        await client.post(
            "/api/v1/auth/reset-password", json={"token": token, "password": "Another-Password!"}
        )
    ).status_code == 400
    assert (
        await client.post(
            "/api/v1/auth/login",
            json={"email": "admin@acme.example.com", "password": "New-Password-For-Tests!"},
        )
    ).status_code == 200
    assert (
        await client.post("/api/v1/auth/forgot-password", json={"email": "absent@acme.example.com"})
    ).status_code == 202
    assert len(captured) == 1


async def test_invitation_email_and_status(client, tenant, monkeypatch):
    _, admin, _ = tenant
    sent = []

    async def send(recipient, subject, body):
        sent.append((recipient, body))
        return True, "Sent"

    monkeypatch.setattr("app.services.mail.send_mail", send)
    r = await client.post(
        "/api/v1/employees",
        headers=admin,
        json={"email": "invited@acme.example.com", "full_name": "Invited"},
    )
    data = r.json()
    assert data["email_sent"] and len(sent) == 1
    uid = data["employee"]["id"]
    user = (await client.get("/api/v1/employees/" + uid, headers=admin)).json()
    assert user["status"] == "invited" and user["invitation_expires_at"]
    old = data["invitation_url"].split("#token=")[1]
    fresh = (await client.post("/api/v1/employees/" + uid + "/invitation", headers=admin)).json()
    assert len(sent) == 2
    assert (
        await client.post(
            "/api/v1/auth/accept-invite", json={"token": old, "password": "Invitation-Password!"}
        )
    ).status_code == 400
    assert (
        await client.post(
            "/api/v1/auth/accept-invite",
            json={
                "token": fresh["invitation_url"].split("#token=")[1],
                "password": "Invitation-Password!",
            },
        )
    ).status_code == 200


async def test_analytics_quality_csv_and_sessions(client, tenant):
    _, headers, models = tenant
    chat = await create_chat(client, headers)
    await client.post(f"/api/v1/chats/{chat}/messages", headers=headers, json=body(models[0]["id"]))
    quality = (await client.get("/api/v1/analytics/quality", headers=headers)).json()
    assert quality["current"]["requests"] == 1 and quality["previous"]["requests"] == 0
    assert quality["current"]["average_ms"] is not None
    assert (await client.get("/api/v1/analytics/departments", headers=headers)).json()[0][
        "label"
    ] == "Без отдела"
    await client.patch("/api/v1/auth/me", headers=headers, json={"full_name": "=UNSAFE()"})
    export = await client.get("/api/v1/analytics/export", headers=headers)
    assert export.status_code == 200 and "'=UNSAFE()" in export.text
    assert "attachment" in export.headers["content-disposition"]
    sessions = (await client.get("/api/v1/auth/sessions", headers=headers)).json()
    assert len(sessions) == 1 and sessions[0]["current"]
    _, other = await register(client, "other")
    assert (
        await client.delete("/api/v1/auth/sessions/" + sessions[0]["id"], headers=other)
    ).status_code == 404
    assert (
        await client.delete("/api/v1/auth/sessions/" + sessions[0]["id"], headers=headers)
    ).status_code == 204
    assert (await client.get("/api/v1/auth/me", headers=headers)).status_code == 401


@pytest.mark.parametrize("format", ["docx", "xlsx", "pdf"])
async def test_real_document_formats(format):
    buffer = io.BytesIO()
    if format == "docx":
        from docx import Document

        document = Document()
        document.add_paragraph("Revenue 4200")
        document.save(buffer)
    elif format == "xlsx":
        from openpyxl import Workbook

        workbook = Workbook()
        workbook.active.append(["Revenue", 4200])
        workbook.save(buffer)
    else:
        from pypdf import PdfWriter
        from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject

        writer = PdfWriter()
        page = writer.add_blank_page(width=300, height=300)
        font = DictionaryObject(
            {
                NameObject("/Type"): NameObject("/Font"),
                NameObject("/Subtype"): NameObject("/Type1"),
                NameObject("/BaseFont"): NameObject("/Helvetica"),
            }
        )
        page[NameObject("/Resources")] = DictionaryObject(
            {NameObject("/Font"): DictionaryObject({NameObject("/F1"): font})}
        )
        stream = DecodedStreamObject()
        stream.set_data(b"BT /F1 12 Tf 10 100 Td (Revenue 4200) Tj ET")
        page[NameObject("/Contents")] = writer._add_object(stream)
        writer.write(buffer)
    chunks = extract("sample." + format, buffer.getvalue())
    assert any("4200" in c["content"] for c in chunks)
    assert chunks[0]["locator"]


async def test_invalid_documents_and_limits(client, tenant):
    _, headers, _ = tenant
    r = await client.post(
        "/api/v1/documents",
        headers=headers,
        files={"file": ("bad.docx", b"invalid")},
        data={"kind": "knowledge"},
    )
    assert r.status_code == 422
    r = await client.post(
        "/api/v1/documents",
        headers=headers,
        files={"file": ("huge.txt", b"x" * (10 * 1024 * 1024 + 1))},
        data={"kind": "knowledge"},
    )
    assert r.status_code == 413


async def test_reconcile_only_unpriced_requests_and_budget_activation(client, tenant):
    _, admin, models = tenant
    mid = models[0]["id"]
    await client.patch(
        "/api/v1/models/" + mid,
        headers=admin,
        json={"input_price": None, "output_price": None},
    )
    chat = await create_chat(client, admin)
    assert (
        await client.post(f"/api/v1/chats/{chat}/messages", headers=admin, json=body(mid))
    ).status_code == 200
    assert (
        await client.put(
            "/api/v1/budgets/organization", headers=admin, json={"monthly_budget": "10"}
        )
    ).status_code == 409
    await client.patch(
        "/api/v1/models/" + mid,
        headers=admin,
        json={"input_price": "1", "output_price": "2"},
    )
    result = await client.post("/api/v1/budgets/reconcile", headers=admin)
    assert result.json() == {"updated": 1, "remaining": 0}
    async with Session() as db:
        usage = await db.scalar(select(Usage))
        original_cost = usage.estimated_cost
        assert (
            original_cost
            == (Decimal(usage.input_tokens) + Decimal(usage.output_tokens) * 2) / 1_000_000
        )
        assert usage.input_price_snapshot == 1 and usage.output_price_snapshot == 2
    await client.patch(
        "/api/v1/models/" + mid,
        headers=admin,
        json={"input_price": "100", "output_price": "200"},
    )
    assert (await client.post("/api/v1/budgets/reconcile", headers=admin)).json() == {
        "updated": 0,
        "remaining": 0,
    }
    async with Session() as db:
        assert (await db.scalar(select(Usage))).estimated_cost == original_cost
    assert (
        await client.put(
            "/api/v1/budgets/organization", headers=admin, json={"monthly_budget": "10"}
        )
    ).status_code == 204
    _, employee, _ = await create_employee(client, admin, [mid])
    assert (await client.post("/api/v1/budgets/reconcile", headers=employee)).status_code == 403
