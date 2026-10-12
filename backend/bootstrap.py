"""Persist random development secrets; production always requires explicit env secrets."""

import json
import os
import secrets
import subprocess
import sys
from pathlib import Path

from cryptography.fernet import Fernet

if not os.getenv("JWT_SECRET") or not os.getenv("ENCRYPTION_KEY"):
    if os.getenv("ENVIRONMENT") == "production":
        raise RuntimeError("Production requires JWT_SECRET and ENCRYPTION_KEY")
    destination = Path("/run/companyai/secrets.json")
    if not destination.exists():
        generated = {
            "JWT_SECRET": secrets.token_urlsafe(48),
            "ENCRYPTION_KEY": Fernet.generate_key().decode(),
        }
        try:
            fd = os.open(destination, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
            with os.fdopen(fd, "w") as stream:
                json.dump(generated, stream)
        except FileExistsError:
            pass
    saved = json.loads(destination.read_text())
    for key, value in saved.items():
        if not os.getenv(key):
            os.environ[key] = value
subprocess.run([sys.executable, "-m", "alembic", "upgrade", "head"], check=True)
os.execvp(
    sys.executable,
    [
        sys.executable,
        "-m",
        "uvicorn",
        "app.main:app",
        "--host",
        "0.0.0.0",
        "--port",
        "8000",
        "--no-access-log",
    ],
)
