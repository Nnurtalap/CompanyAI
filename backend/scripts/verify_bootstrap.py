"""Run inside the temporary bootstrap-check container after it starts."""

import json
import secrets
import urllib.request
from pathlib import Path
from uuid import uuid4

from cryptography.fernet import Fernet

stored = json.loads(Path("/run/companyai/secrets.json").read_text())
assert len(stored["JWT_SECRET"]) >= 32
Fernet(stored["ENCRYPTION_KEY"].encode())
assert Path("/run/companyai/secrets.json").stat().st_mode & 0o077 == 0
base = "http://127.0.0.1:8000"
with urllib.request.urlopen(base + "/health") as response:
    assert json.load(response)["status"] == "ok"
suffix = secrets.token_hex(6)


def call(route, body=None, token=None):
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = "Bearer " + token
    request = urllib.request.Request(
        base + "/api/v1" + route,
        data=json.dumps(body).encode() if body is not None else None,
        headers=headers,
    )
    with urllib.request.urlopen(request) as response:
        return json.load(response)


auth = call(
    "/auth/register",
    {
        "email": f"bootstrap-{suffix}@example.com",
        "password": secrets.token_urlsafe(20),
        "full_name": "Bootstrap Test",
        "organization_name": "Bootstrap Test",
        "slug": "bootstrap-" + suffix,
    },
)
models = call("/models/available", token=auth["access_token"])
chat = call("/chats", {}, auth["access_token"])

result = call(
    f"/chats/{chat['id']}/messages",
    {
        "content": "Bootstrap demo",
        "model_id": models[0]["id"],
        "max_output_tokens": 32,
        "idempotency_key": str(uuid4()),
    },
    auth["access_token"],
)
assert result["usage"]["total_tokens"] > 0
print(
    "Automatic random secrets, file permissions, health, registration, encryption and Mock generation: OK"
)
