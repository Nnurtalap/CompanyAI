from decimal import Decimal
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, EmailStr, Field


class AccessSettings(BaseModel):
    full_name: str | None = Field(default=None, min_length=1, max_length=120)
    role: Literal["admin", "employee"] | None = None
    department_id: UUID | None = None
    monthly_token_limit: int = Field(ge=0, le=2_000_000_000)
    model_ids: list[UUID] = Field(max_length=100)
    monthly_budget: Decimal | None = Field(default=None, ge=0, le=1_000_000)


class DepartmentInput(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    monthly_budget: Decimal | None = Field(default=None, ge=0, le=1_000_000)
    model_ids: list[UUID] = Field(default_factory=list, max_length=100)


class BudgetInput(BaseModel):
    monthly_budget: Decimal | None = Field(default=None, ge=0, le=1_000_000)
    alert_percent: int = Field(default=80, ge=1, le=99)


class AssistantInput(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    description: str = Field(default="", max_length=500)
    instructions: str = Field(min_length=1, max_length=4000)
    starter_prompt: str = Field(default="", max_length=12000)
    model_id: UUID | None = None
    use_knowledge: bool = False
    department_id: UUID | None = None
    is_active: bool = True


class FolderInput(BaseModel):
    name: str = Field(min_length=1, max_length=80)


class ForgotPassword(BaseModel):
    email: EmailStr


class ResetPassword(BaseModel):
    token: str = Field(min_length=20, max_length=200)
    password: str = Field(min_length=12, max_length=128)
