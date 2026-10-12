"""Opt-in live check. Exactly two short GPT-4o mini calls; never prints credentials."""

import json
import os
import secrets
from decimal import Decimal
from pathlib import Path
from uuid import uuid4

import httpx


def main():
    key_path = Path(os.environ["OPENAI_TEST_KEY_FILE"])
    key = key_path.read_text(encoding="utf-8").strip()
    suffix = secrets.token_hex(5)
    base = os.getenv("LIVE_API_URL", "http://localhost:3000/api/v1")
    provider_id = None
    result = {"model": "gpt-4o-mini", "max_calls": 2, "output_limit_per_call": 32}
    with httpx.Client(base_url=base, timeout=90, trust_env=False) as client:

        def call(method, endpoint, expected=200, **kw):
            response = client.request(method, endpoint, **kw)
            if response.status_code != expected:
                raise RuntimeError(f"{method} {endpoint}: HTTP {response.status_code}")
            return response.json() if response.content else None

        auth = call(
            "POST",
            "/auth/register",
            201,
            json={
                "email": f"live-{suffix}@example.com",
                "password": secrets.token_urlsafe(24),
                "full_name": "OpenAI Test Admin",
                "organization_name": "OpenAI integration test",
                "slug": "openai-test-" + suffix,
                "timezone": "Asia/Qyzylorda",
                "country_code": "KZ",
                "region_code": "KZ-71",
            },
        )
        admin = {"Authorization": "Bearer " + auth["access_token"]}
        result["company_slug"] = "openai-test-" + suffix
        try:
            original_models = call("GET", "/models", headers=admin)
            provider = call(
                "POST",
                "/providers",
                201,
                headers=admin,
                json={"provider": "openai", "api_key": key, "models": []},
            )
            provider_id = provider["id"]
            assert "api_key" not in json.dumps(provider)
            check = call("POST", f"/providers/{provider_id}/test", headers=admin, json={})
            assert check["valid"] and "gpt-4o-mini" in check["available_models"]
            call(
                "POST",
                f"/providers/{provider_id}/models",
                204,
                headers=admin,
                json=[
                    {
                        "model_identifier": "gpt-4o-mini",
                        "display_name": "GPT-4o mini",
                        "supports_temperature": True,
                        "input_price": "0.15",
                        "output_price": "0.60",
                    }
                ],
            )
            models = call("GET", "/models", headers=admin)
            model = next(m for m in models if m["model_identifier"] == "gpt-4o-mini")
            call(
                "PATCH",
                f"/employees/{auth['user']['id']}/model-access",
                204,
                headers=admin,
                json={"model_ids": [model["id"]]},
            )
            invitation = call(
                "POST",
                "/employees",
                201,
                headers=admin,
                json={
                    "email": f"live-employee-{suffix}@example.com",
                    "full_name": "OpenAI Test Employee",
                    "monthly_token_limit": 10000,
                    "model_ids": [model["id"]],
                },
            )
            employee_auth = call(
                "POST",
                "/auth/accept-invite",
                json={
                    "token": invitation["invitation_url"].split("#token=")[1],
                    "password": secrets.token_urlsafe(24),
                },
            )
            employee = {"Authorization": "Bearer " + employee_auth["access_token"]}
            available = call("GET", "/models/available", headers=employee)
            assert len(available) == 1 and available[0]["model_identifier"] == "gpt-4o-mini"
            chat = call("POST", "/chats", 201, headers=admin, json={})["id"]
            response = call(
                "POST",
                f"/chats/{chat}/messages",
                headers=admin,
                json={
                    "model_id": model["id"],
                    "content": "Reply with exactly: Integration OK.",
                    "system_prompt": "Be brief.",
                    "max_output_tokens": 32,
                    "idempotency_key": str(uuid4()),
                },
            )
            first = response["usage"]
            assert first["total_tokens"] > 0 and not first["is_estimated"]
            assert first["output_tokens"] <= 32
            chat = call("POST", "/chats", 201, headers=employee, json={})["id"]
            payload = {
                "model_id": model["id"],
                "content": "Reply with exactly: Streaming OK.",
                "system_prompt": "Be brief.",
                "max_output_tokens": 32,
                "idempotency_key": str(uuid4()),
            }
            events = []
            deltas = []
            with client.stream(
                "POST", f"/chats/{chat}/stream", headers=employee, json=payload
            ) as response:
                assert response.status_code == 200
                event = ""
                for line in response.iter_lines():
                    if line.startswith("event: "):
                        event = line[7:]
                        events.append(event)
                    elif line.startswith("data: "):
                        data = json.loads(line[6:])
                        if event == "delta":
                            deltas.append(data)
                        if event == "usage":
                            second = data
            assert all(e in events for e in ["start", "delta", "usage", "done"])
            assert deltas and "error" not in events
            assert second["total_tokens"] > 0 and not second["is_estimated"]
            assert second["output_tokens"] <= 32
            detail = call("GET", f"/chats/{chat}", headers=employee)
            assert len(detail["messages"]) == 2 and detail["messages"][1]["content"]
            quota = call("GET", "/quotas/me", headers=employee)
            assert quota["used_tokens"] == second["total_tokens"] and quota["reserved_tokens"] == 0
            call("POST", f"/chats/{chat}/stream", 409, headers=employee, json=payload)
            call(
                "POST",
                f"/chats/{chat}/messages",
                403,
                headers=employee,
                json={
                    **payload,
                    "model_id": original_models[0]["id"],
                    "idempotency_key": str(uuid4()),
                },
            )
            overview = call("GET", "/analytics/overview?period=7", headers=admin)
            assert overview["period_requests"] == 2
            total_input = first["input_tokens"] + second["input_tokens"]
            total_output = first["output_tokens"] + second["output_tokens"]
            result.update(
                {
                    "passed": True,
                    "actual_calls": 2,
                    "input_tokens": total_input,
                    "output_tokens": total_output,
                    "total_tokens": total_input + total_output,
                    "estimated_usd": str(
                        (
                            Decimal(total_input) * Decimal("0.15")
                            + Decimal(total_output) * Decimal("0.60")
                        )
                        / 1000000
                    ),
                    "stream_events": sorted(set(events)),
                    "quota_checked": True,
                    "history_checked": True,
                    "rbac_checked": True,
                }
            )
        finally:
            if provider_id:
                call(
                    "PATCH",
                    f"/providers/{provider_id}",
                    headers=admin,
                    json={"is_active": False, "api_key": "test-key-cleared"},
                )
                result["credential_disabled_and_key_removed"] = True
            key_path.unlink(missing_ok=True)
            key = ""
    report = Path(__file__).resolve().parents[2] / "docs" / "live-openai-result.json"
    report.write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps(result, ensure_ascii=False))


if __name__ == "__main__":
    main()
