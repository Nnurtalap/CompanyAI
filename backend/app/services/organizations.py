import re
import secrets
import unicodedata

import pycountry
from fastapi import HTTPException
from sqlalchemy import select

from app.config import get_settings
from app.models import Organization

KZ_REGIONS = {
    "KZ-10": "Абайская область",
    "KZ-11": "Акмолинская область",
    "KZ-15": "Актюбинская область",
    "KZ-19": "Алматинская область",
    "KZ-23": "Атырауская область",
    "KZ-27": "Западно-Казахстанская область",
    "KZ-31": "Жамбылская область",
    "KZ-33": "Область Жетісу",
    "KZ-35": "Карагандинская область",
    "KZ-39": "Костанайская область",
    "KZ-43": "Кызылординская область",
    "KZ-47": "Мангистауская область",
    "KZ-55": "Павлодарская область",
    "KZ-59": "Северо-Казахстанская область",
    "KZ-61": "Туркестанская область",
    "KZ-62": "Область Ұлытау",
    "KZ-63": "Восточно-Казахстанская область",
    "KZ-71": "Астана",
    "KZ-75": "Алматы",
    "KZ-79": "Шымкент",
}
TRANSLITERATION = dict(
    zip(
        "абвгдеёжзийклмнопрстуфхцчшщъыьэюя",
        [
            "a",
            "b",
            "v",
            "g",
            "d",
            "e",
            "e",
            "zh",
            "z",
            "i",
            "y",
            "k",
            "l",
            "m",
            "n",
            "o",
            "p",
            "r",
            "s",
            "t",
            "u",
            "f",
            "h",
            "ts",
            "ch",
            "sh",
            "sch",
            "",
            "y",
            "",
            "e",
            "yu",
            "ya",
        ],
        strict=True,
    )
)


def slugify(name: str) -> str:
    normalized = "".join(TRANSLITERATION.get(c, c) for c in name.lower())
    normalized = unicodedata.normalize("NFKD", normalized).encode("ascii", "ignore").decode()
    result = re.sub(r"[^a-z0-9]+", "-", normalized).strip("-")[:64].rstrip("-")
    return result if len(result) >= 3 else "company"


def geography(country_code, region_code, region_name=None):
    if country_code is None:
        if region_code or region_name:
            raise ValueError("Сначала выберите страну")
        return None, None, None
    country_code = country_code.upper()
    if not pycountry.countries.get(alpha_2=country_code):
        raise ValueError("Выберите страну из списка")
    if country_code == "KZ":
        if region_code not in KZ_REGIONS:
            raise ValueError("Выберите область или город республиканского значения")
        return country_code, region_code, KZ_REGIONS[region_code]
    if region_code is not None:
        raise ValueError("Для этой страны справочник регионов пока недоступен")
    return country_code, None, region_name.strip() if region_name else None


async def unique_slug(db, name: str) -> str:
    candidate = slugify(name)
    if not await db.scalar(select(Organization.id).where(Organization.slug == candidate)):
        return candidate
    # Random suffix avoids numbered enumeration and collision-prone COUNT-based allocation.
    return candidate + "-" + secrets.token_hex(3)


async def link_preview(db, name: str, slug: str | None):
    candidate = slug if slug else await unique_slug(db, name)
    if not re.fullmatch(r"[a-z0-9][a-z0-9-]{2,79}", candidate):
        raise HTTPException(422, "От 3 до 80 символов: латиница, цифры и дефис")
    available = not bool(
        await db.scalar(select(Organization.id).where(Organization.slug == candidate))
    )
    return {
        "slug": candidate,
        "url": f"{get_settings().frontend_origin}/company/{candidate}",
        "available": available,
    }


async def public_company(db, slug):
    org = await db.scalar(select(Organization).where(Organization.slug == slug))
    if not org:
        raise HTTPException(404, "Компания не найдена")
    return {"name": org.name, "slug": org.slug}


async def patch_company(db, actor, data):
    org = await db.get(Organization, actor.organization_id)
    updates = data.model_dump(exclude_unset=True)
    try:
        country, region, label = geography(
            updates.get("country_code", org.country_code),
            updates.get("region_code", org.region_code),
            updates.get("region_name", org.region_name),
        )
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    org.country_code, org.region_code, org.region_name = country, region, label
    for key in ("name", "city"):
        if key in updates:
            setattr(org, key, updates[key])
    from app.services.audit import record

    record(db, actor, "organization.update", org.id, {"name": org.name})
    await db.commit()
    return org
