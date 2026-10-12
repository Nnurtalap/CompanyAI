from conftest import create_chat, create_employee, register
from test_platform import body


async def new_company(client, **extra):
    return await client.post(
        "/api/v1/auth/register",
        json={
            "email": "location@example.com",
            "password": "Geography-Password!",
            "full_name": "Айдана Тест",
            "organization_name": "Тех Нова",
            "country_code": "KZ",
            "region_code": "KZ-71",
            "timezone": "Asia/Qyzylorda",
            **extra,
        },
    )


async def test_geography_catalog_and_generated_link(client):
    countries = (await client.get("/api/v1/organizations/countries")).json()
    assert len(countries) > 200 and any(r["code"] == "KZ" for r in countries)
    regions = (await client.get("/api/v1/organizations/regions?country=KZ")).json()
    assert len(regions) == 20 and len({r["code"] for r in regions}) == 20
    assert (await client.get("/api/v1/organizations/regions?country=US")).json() == []
    response = await new_company(client)
    assert response.status_code == 201, response.text
    headers = {"Authorization": "Bearer " + response.json()["access_token"]}
    org = (await client.get("/api/v1/organizations/me", headers=headers)).json()
    assert (org["slug"], org["country_code"], org["region_code"], org["region_name"]) == (
        "teh-nova",
        "KZ",
        "KZ-71",
        "Астана",
    )
    public = (await client.get("/api/v1/organizations/public/" + org["slug"])).json()
    assert public == {"name": "Тех Нова", "slug": "teh-nova"}
    duplicate = await new_company(client, email="second@example.com")
    assert duplicate.status_code == 201
    other = (
        await client.get(
            "/api/v1/organizations/me",
            headers={"Authorization": "Bearer " + duplicate.json()["access_token"]},
        )
    ).json()
    assert other["slug"].startswith("teh-nova-") and other["slug"] != org["slug"]


async def test_registration_rejects_invalid_geography(client):
    for fields in [
        {"region_code": None},
        {"region_code": "KZ-OLD"},
        {"country_code": "XX"},
        {"country_code": "US", "region_code": "KZ-71"},
    ]:
        assert (await new_company(client, **fields)).status_code == 422


async def test_custom_link_collision_and_email_errors(client, tenant):
    r = await new_company(client, slug="acme")
    assert r.status_code == 409 and r.json()["detail"]["field"] == "slug"
    r = await new_company(client, email="admin@acme.example.com")
    assert r.status_code == 409 and r.json()["detail"]["field"] == "email"
    preview = (await client.get("/api/v1/organizations/link?name=Acme&slug=acme")).json()
    assert not preview["available"] and preview["url"].endswith("/company/acme")
    assert (
        await client.get("/api/v1/organizations/link?name=Acme&slug=bad%20name")
    ).status_code == 422


async def test_company_login_scope(client, tenant):
    await register(client, "other")
    credentials = {"email": "admin@acme.example.com", "password": "Secure-Test-Password!"}
    assert (
        await client.post("/api/v1/auth/login", json={**credentials, "company_slug": "other"})
    ).status_code == 401
    assert (
        await client.post("/api/v1/auth/login", json={**credentials, "company_slug": "acme"})
    ).status_code == 200
    assert (await client.get("/api/v1/organizations/public/missing")).status_code == 404


async def test_company_settings_authorization_and_location(client, tenant):
    _, admin, models = tenant
    _, employee, _ = await create_employee(client, admin, [models[0]["id"]])
    fields = {"name": "Компания", "country_code": "KZ", "region_code": "KZ-43", "city": "Кызылорда"}
    assert (
        await client.patch("/api/v1/organizations/me", headers=employee, json=fields)
    ).status_code == 403
    r = await client.patch("/api/v1/organizations/me", headers=admin, json=fields)
    assert r.status_code == 200 and r.json()["region_name"] == "Кызылординская область"
    assert r.json()["slug"] == "acme"
    assert (
        await client.patch(
            "/api/v1/organizations/me", headers=admin, json={**fields, "region_code": "KZ-OLD"}
        )
    ).status_code == 422
    r = await client.patch(
        "/api/v1/organizations/me",
        headers=admin,
        json={
            "name": "Компания",
            "country_code": "US",
            "region_code": None,
            "region_name": "California",
        },
    )
    assert r.status_code == 200 and r.json()["region_name"] == "California"


async def test_analytics_period_and_disabled_model_count(client, tenant):
    _, headers, models = tenant
    chat = await create_chat(client, headers)
    r = await client.post(
        "/api/v1/chats/" + chat + "/messages", headers=headers, json=body(models[0]["id"])
    )
    assert r.status_code == 200
    for period in [7, 30, 90]:
        d = (
            await client.get("/api/v1/analytics/overview?period=" + str(period), headers=headers)
        ).json()
        assert len(d["days"]) == period
        assert d["available_models"] == 2 and d["period_requests"] == 1
        assert d["period_tokens"] == d["tokens"] > 0
    await client.patch(
        "/api/v1/models/" + models[0]["id"], headers=headers, json={"is_enabled": False}
    )
    d = (await client.get("/api/v1/analytics/overview", headers=headers)).json()
    assert d["available_models"] == 1
    assert (
        await client.get("/api/v1/analytics/overview?period=99999", headers=headers)
    ).status_code == 422
