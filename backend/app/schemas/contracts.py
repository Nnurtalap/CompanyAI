from datetime import datetime
from decimal import Decimal
from typing import Literal
from uuid import UUID
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator, model_validator


class ORM(BaseModel):
    model_config = ConfigDict(from_attributes=True)


class Login(BaseModel):
    email: EmailStr
    password: str = Field(min_length=1, max_length=128)
    company_slug: str | None = Field(default=None, max_length=80)

    @field_validator("email")
    @classmethod
    def normalize_email(cls, v):
        return v.lower()


class Password(BaseModel):
    password: str = Field(min_length=12, max_length=128)


class Register(Login):
    password: str = Field(min_length=12, max_length=128)
    full_name: str = Field(min_length=1, max_length=120)
    organization_name: str = Field(min_length=1, max_length=120)
    slug: str | None = Field(default=None, pattern=r"^[a-z0-9][a-z0-9-]{2,79}$")
    country_code: str | None = Field(default=None, min_length=2, max_length=2)
    region_code: str | None = Field(default=None, max_length=20)
    region_name: str | None = Field(default=None, max_length=120)
    city: str | None = Field(default=None, max_length=120)

    @model_validator(mode="after")
    def validate_geography(self):
        from app.services.organizations import geography

        self.country_code, self.region_code, self.region_name = geography(
            self.country_code, self.region_code, self.region_name
        )
        return self

    timezone: str = "UTC"

    @field_validator("timezone")
    @classmethod
    def valid_timezone(cls, v):
        try:
            ZoneInfo(v)
        except ZoneInfoNotFoundError as exc:
            raise ValueError("Неизвестный часовой пояс") from exc
        return v


class AcceptInvite(Password):
    token: str = Field(min_length=20, max_length=200)


class UserOut(ORM):
    id: UUID
    organization_id: UUID
    email: str
    full_name: str
    role: str
    is_active: bool
    monthly_token_limit: int
    department_id: UUID | None = None
    monthly_budget: Decimal | None = None
    created_at: datetime


class AuthOut(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: UserOut


class OrganizationOut(ORM):
    id: UUID
    name: str
    slug: str
    timezone: str
    country_code: str | None
    region_code: str | None
    region_name: str | None
    city: str | None
    created_at: datetime


class OrganizationPatch(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    country_code: str | None = Field(default=None, min_length=2, max_length=2)
    region_code: str | None = Field(default=None, max_length=20)
    region_name: str | None = Field(default=None, max_length=120)
    city: str | None = Field(default=None, max_length=120)


class ProfilePatch(BaseModel):
    full_name: str = Field(min_length=1, max_length=120)


class PasswordChange(Password):
    current_password: str = Field(max_length=128)


class EmployeeCreate(BaseModel):
    email: EmailStr
    full_name: str = Field(min_length=1, max_length=120)
    role: Literal["admin", "employee"] = "employee"
    monthly_token_limit: int = Field(default=100000, ge=0, le=2_000_000_000)
    model_ids: list[UUID] = Field(default_factory=list, max_length=100)


class EmployeePatch(BaseModel):
    department_id: UUID | None = None
    full_name: str | None = Field(default=None, min_length=1, max_length=120)
    role: Literal["admin", "employee"] | None = None


class StatusPatch(BaseModel):
    is_active: bool


class AccessPatch(BaseModel):
    model_ids: list[UUID] = Field(max_length=100)


class QuotaPatch(BaseModel):
    monthly_token_limit: int = Field(ge=0, le=2_000_000_000)


class QuotaOut(BaseModel):
    monthly_token_limit: int
    used_tokens: int
    reserved_tokens: int
    remaining_tokens: int
    period_start: datetime
    period_end: datetime
    timezone: str


class EmployeeOut(UserOut):
    model_ids: list[UUID]
    used_tokens: int
    status: str = "active"
    invitation_expires_at: datetime | None = None


class EmployeePage(BaseModel):
    items: list[EmployeeOut]
    total: int
    page: int
    page_size: int


class InviteOut(BaseModel):
    employee: UserOut
    invitation_url: str
    expires_at: datetime
    email_sent: bool = False
    email_message: str = ""


class ModelInput(BaseModel):
    model_identifier: str = Field(min_length=1, max_length=150, pattern=r"^[a-zA-Z0-9_.:/-]+$")
    display_name: str = Field(min_length=1, max_length=150)
    supports_temperature: bool = False
    input_price: Decimal | None = Field(default=None, ge=0, le=10000)
    output_price: Decimal | None = Field(default=None, ge=0, le=10000)


class ModelPatch(BaseModel):
    display_name: str | None = Field(default=None, min_length=1, max_length=150)
    is_enabled: bool | None = None
    supports_temperature: bool | None = None
    input_price: Decimal | None = Field(default=None, ge=0, le=10000)
    output_price: Decimal | None = Field(default=None, ge=0, le=10000)


class ModelOut(ORM):
    id: UUID
    provider_credential_id: UUID
    model_identifier: str
    display_name: str
    provider_active: bool
    is_enabled: bool
    supports_temperature: bool
    input_price: Decimal | None
    output_price: Decimal | None
    provider: str
    chat_compatible: bool = True
    capability: str = "text"
    capability_reason: str = ""


class ProviderCreate(BaseModel):
    provider: Literal["mock", "openai", "anthropic", "gemini", "ollama"]
    api_key: str = Field(default="", max_length=4096)
    base_url: str | None = Field(default=None, max_length=500)
    models: list[ModelInput] = Field(default_factory=list, max_length=50)


class ProviderPatch(BaseModel):
    api_key: str | None = Field(default=None, max_length=4096)
    is_active: bool | None = None


class ProviderOut(ORM):
    id: UUID
    provider: str
    base_url: str | None
    is_active: bool
    created_at: datetime
    models: list[ModelOut]
    last_checked_at: datetime | None = None
    check_ok: bool | None = None
    check_message: str | None = None


class ProviderTestOut(BaseModel):
    valid: bool
    available_models: list[str]
    catalog: list[dict] = Field(default_factory=list)


class ChatCreate(BaseModel):
    assistant_id: UUID | None = None
    use_knowledge: bool = False
    folder_id: UUID | None = None
    title: str = Field(default="Новый диалог", min_length=1, max_length=120)
    selected_model_id: UUID | None = None


class ChatPatch(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=120)
    folder_id: UUID | None = None
    is_favorite: bool | None = None
    is_pinned: bool | None = None
    assistant_id: UUID | None = None
    use_knowledge: bool | None = None


class ChatOut(ORM):
    folder_id: UUID | None = None
    is_favorite: bool = False
    is_pinned: bool = False
    assistant_id: UUID | None = None
    use_knowledge: bool = False
    id: UUID
    title: str
    selected_model_id: UUID | None
    created_at: datetime
    updated_at: datetime


class MessageOut(ORM):
    sources: list[dict] = Field(default_factory=list)
    id: UUID
    role: str
    content: str
    created_at: datetime


class ChatDetail(ChatOut):
    messages: list[MessageOut]


class GenerateInput(BaseModel):
    content: str = Field(default="", max_length=12000)
    model_id: UUID
    max_output_tokens: int = Field(default=512, ge=32, le=4096)
    temperature: float | None = Field(default=None, ge=0, le=2)
    system_prompt: str = Field(default="Ты — полезный корпоративный AI-ассистент.", max_length=2000)
    idempotency_key: UUID
    regenerate: bool = False
    document_ids: list[UUID] = Field(default_factory=list, max_length=5)
    use_knowledge: bool | None = None


class UsageOut(ORM):
    duration_ms: int | None = None
    id: UUID
    model_label: str
    input_tokens: int
    output_tokens: int
    total_tokens: int
    is_estimated: bool
    estimated_cost: Decimal | None
    status: str
    created_at: datetime


class GenerateOut(BaseModel):
    content: str
    usage: UsageOut


class AnalyticsOverview(BaseModel):
    employees: int
    active_employees: int
    requests: int
    tokens: int
    today_tokens: int
    month_tokens: int
    estimated_cost: Decimal | None
    days: list[dict]
    available_models: int = 0
    period_tokens: int = 0
    period_requests: int = 0


class AnalyticsRow(BaseModel):
    id: str
    label: str
    requests: int
    input_tokens: int
    output_tokens: int
    total_tokens: int
    estimated_cost: Decimal | None


class ModelPerformance(BaseModel):
    model: str
    requests: int
    completed: int
    errors: int
    cancelled: int
    tokens: int
    p50_ms: int | None
    p95_ms: int | None
    estimated_tokens_requests: int
    missing_prices: int
    priced_cost: Decimal


class ModelReport(BaseModel):
    organization: str
    timezone: str
    first_day: str
    last_day: str
    rows: list[ModelPerformance]
