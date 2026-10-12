import pytest
from conftest import create_chat, create_employee
from test_platform import body


@pytest.mark.parametrize("disabled_kind", ["model", "provider"])
async def test_retain_disabled_grants_when_adding_active_model(client, tenant, disabled_kind):
    data, headers, old = tenant
    if disabled_kind == "model":
        await client.patch(
            "/api/v1/models/" + old[0]["id"], headers=headers, json={"is_enabled": False}
        )
    else:
        await client.patch(
            "/api/v1/providers/" + old[0]["provider_credential_id"],
            headers=headers,
            json={"is_active": False},
        )
    created = await client.post(
        "/api/v1/providers",
        headers=headers,
        json={
            "provider": "mock",
            "models": [{"model_identifier": "mock-standard", "display_name": "New active model"}],
        },
    )
    assert created.status_code == 201
    new = created.json()["models"][0]
    assert new["provider_active"] and new["is_enabled"]
    all_ids = [m["id"] for m in old] + [new["id"]]
    changed = await client.patch(
        f"/api/v1/employees/{data['user']['id']}/model-access",
        headers=headers,
        json={"model_ids": all_ids},
    )
    assert changed.status_code == 204, changed.text
    stored = (await client.get(f"/api/v1/employees/{data['user']['id']}", headers=headers)).json()
    assert set(stored["model_ids"]) == set(all_ids)
    available = (await client.get("/api/v1/models/available", headers=headers)).json()
    assert new["id"] in [m["id"] for m in available]
    assert old[0]["id"] not in [m["id"] for m in available]
    chat = await create_chat(client, headers)
    assert (
        await client.post(
            f"/api/v1/chats/{chat}/messages", headers=headers, json=body(old[0]["id"])
        )
    ).status_code == 403


@pytest.mark.parametrize("disabled_kind", ["model", "provider"])
async def test_new_disabled_grant_rejected_without_replacing_existing(
    client, tenant, disabled_kind
):
    _, headers, models = tenant
    employee, _, _ = await create_employee(client, headers, [models[1]["id"]])
    if disabled_kind == "model":
        await client.patch(
            "/api/v1/models/" + models[0]["id"], headers=headers, json={"is_enabled": False}
        )
    else:
        await client.patch(
            "/api/v1/providers/" + models[0]["provider_credential_id"],
            headers=headers,
            json={"is_active": False},
        )
    response = await client.patch(
        f"/api/v1/employees/{employee['id']}/model-access",
        headers=headers,
        json={"model_ids": [models[0]["id"]]},
    )
    assert response.status_code == 409
    assert models[0]["display_name"] in response.json()["detail"]
    stored = (await client.get(f"/api/v1/employees/{employee['id']}", headers=headers)).json()
    assert stored["model_ids"] == [models[1]["id"]]
    # The API reports connection state so the UI can disable new selections.
    listed = (await client.get("/api/v1/models", headers=headers)).json()
    assert all(m["provider_active"] == (disabled_kind != "provider") for m in listed)
