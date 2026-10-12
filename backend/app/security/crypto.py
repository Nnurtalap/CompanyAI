import hashlib
import secrets
from datetime import UTC, datetime, timedelta

import jwt
from cryptography.fernet import Fernet
from pwdlib import PasswordHash

from app.config import get_settings

password_hash = PasswordHash.recommended()


def digest(value: str) -> str:
    return hashlib.sha256(value.encode()).hexdigest()


def random_token() -> str:
    return secrets.token_urlsafe(48)


def encrypt(value: str) -> str:
    return Fernet(get_settings().encryption_key.encode()).encrypt(value.encode()).decode()


def decrypt(value: str) -> str:
    return Fernet(get_settings().encryption_key.encode()).decrypt(value.encode()).decode()


def token(user_id, session_id, kind: str, expires: datetime, jti: str) -> str:
    return jwt.encode(
        {
            "sub": str(user_id),
            "sid": str(session_id),
            "type": kind,
            "exp": expires,
            "iat": datetime.now(UTC),
            "jti": jti,
            "iss": "companyai",
            "aud": "companyai",
        },
        get_settings().jwt_secret,
        algorithm="HS256",
    )


def decode(value: str, kind: str) -> dict:
    payload = jwt.decode(
        value,
        get_settings().jwt_secret,
        algorithms=["HS256"],
        issuer="companyai",
        audience="companyai",
        options={"require": ["sub", "sid", "type", "exp", "jti", "iat"]},
    )
    if payload["type"] != kind:
        raise jwt.InvalidTokenError("Incorrect token type")
    return payload


def access_token(user_id, session_id) -> str:
    return token(
        user_id,
        session_id,
        "access",
        datetime.now(UTC) + timedelta(minutes=get_settings().access_minutes),
        random_token(),
    )
