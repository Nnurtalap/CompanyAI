"""Run the server checks inside the disposable compose.check.yml stack."""

import os
import secrets
import subprocess
import sys
from pathlib import Path

from cryptography.fernet import Fernet

if __name__ == "__main__":
    os.chdir(Path(__file__).resolve().parents[1])
    os.environ["JWT_SECRET"] = secrets.token_urlsafe(48)
    os.environ["ENCRYPTION_KEY"] = Fernet.generate_key().decode()
    for args in [
        ["alembic", "upgrade", "head"],
        ["alembic", "check"],
        ["pytest", "-q", "--tb=short"],
    ]:
        subprocess.run([sys.executable, "-m", *args], check=True)
