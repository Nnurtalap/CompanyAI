"""Conservative endpoint compatibility, independent of account availability."""


def capability(provider: str, identifier: str) -> dict:
    name = identifier.lower()
    kind, reason = "text", ""
    if any(part in name for part in ("tts", "transcribe", "whisper", "audio", "realtime")):
        kind, reason = "audio", "Голосовая модель: обычный текстовый чат её не поддерживает."
    elif any(part in name for part in ("embedding", "embed-", "text-embedding")):
        kind, reason = "embedding", "Модель поиска и индексации, не генерации ответов."
    elif "moderation" in name:
        kind, reason = "moderation", "Модель проверки контента, не диалогов."
    elif any(
        part in name
        for part in ("dall-e", "gpt-image", "imagen", "sora", "veo", "image-generation")
    ):
        kind, reason = "media", "Модель изображений или видео, не текстового чата."
    elif any(part in name for part in ("deep-research", "computer-use", "codex")):
        kind, reason = (
            "specialized",
            "Специализированная модель: требуется другой API или инструменты.",
        )
    elif provider == "openai" and not name.startswith(
        ("gpt-", "chatgpt-", "o1", "o3", "o4", "ft:gpt-")
    ):
        kind, reason = "unknown", "Совместимость с Chat Completions не подтверждена."
    elif provider == "gemini" and not name.startswith("gemini"):
        kind, reason = "unknown", "Совместимость с текстовым чатом не подтверждена."
    return {
        "identifier": identifier,
        "capability": kind,
        "chat_compatible": kind == "text",
        "reason": reason,
    }
