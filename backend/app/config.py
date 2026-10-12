from functools import lru_cache

from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")
    environment: str = "development"
    database_url: str = "postgresql+asyncpg://companyai:companyai@postgres:5432/companyai"
    redis_url: str = "redis://redis:6379/0"
    jwt_secret: str
    encryption_key: str
    frontend_origin: str = "http://localhost:3000"
    access_minutes: int = 15
    refresh_days: int = 14
    provider_timeout: int = 120
    # Explicit operator-controlled origins; admins cannot expand this list.
    allowed_openai_origins: list[str] = ["https://api.openai.com"]
    ollama_origin: str = "http://host.docker.internal:11434"
    request_body_limit: int = 65536
    document_body_limit: int = 11 * 1024 * 1024
    smtp_host: str = ""
    smtp_port: int = 587
    smtp_username: str = ""
    smtp_password: str = ""
    smtp_from: str = "CompanyAI <noreply@localhost>"
    smtp_starttls: bool = True
    smtp_ssl: bool = False

    @field_validator("jwt_secret")
    @classmethod
    def strong_secret(cls, value: str) -> str:
        if len(value) < 32:
            raise ValueError("JWT_SECRET must contain at least 32 characters")
        return value


@lru_cache
def get_settings() -> Settings:
    return Settings()
