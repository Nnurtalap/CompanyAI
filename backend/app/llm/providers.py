import asyncio
import json
import math
from urllib.parse import urlsplit

import httpx

from app.config import get_settings
from app.llm.base import LLMEvent, LLMProvider, ProviderError

DEFAULT_BASES = {
    "openai": "https://api.openai.com/v1",
    "anthropic": "https://api.anthropic.com/v1",
    "gemini": "https://generativelanguage.googleapis.com/v1beta",
}


def validate_base(provider: str, supplied: str | None) -> str | None:
    if provider == "mock":
        if supplied:
            raise ValueError("Demo-провайдер не принимает Base URL")
        return None
    if provider == "ollama":
        configured = get_settings().ollama_origin.rstrip("/")
        if supplied and supplied.rstrip("/") != configured:
            raise ValueError("Разрешён только настроенный оператором адрес Ollama")
        parsed = urlsplit(configured)
        if (
            parsed.scheme not in {"http", "https"}
            or parsed.username
            or parsed.password
            or parsed.query
            or parsed.fragment
            or parsed.path not in {"", "/"}
        ):
            raise ValueError("Некорректный OLLAMA_ORIGIN")
        return configured
    value = (supplied or DEFAULT_BASES[provider]).rstrip("/")
    parsed = urlsplit(value)
    if (
        parsed.scheme != "https"
        or parsed.username
        or parsed.password
        or parsed.query
        or parsed.fragment
    ):
        raise ValueError("Требуется разрешённый HTTPS Base URL")
    if provider != "openai":
        if value != DEFAULT_BASES[provider]:
            raise ValueError("Для этого провайдера используется официальный адрес")
    else:
        origin = f"{parsed.scheme}://{parsed.netloc}"
        if origin not in get_settings().allowed_openai_origins or parsed.path != "/v1":
            raise ValueError("Origin должен быть в серверном allowlist, путь — /v1")
    return value


async def check_response(response: httpx.Response):
    if response.is_success:
        return
    # Never expose upstream bodies, request URLs or credentials.
    mapping = {
        401: ("invalid_key", "Провайдер отклонил API-ключ"),
        403: ("provider_forbidden", "Нет доступа у провайдера"),
        404: ("model_unavailable", "Модель недоступна"),
        429: ("provider_rate_limit", "Лимит запросов провайдера"),
    }
    code, message = mapping.get(
        response.status_code, ("provider_error", "Провайдер временно недоступен")
    )
    raise ProviderError(
        code, message, rejected=response.status_code in {400, 401, 403, 404, 422, 429}
    )


async def sse_json(response: httpx.Response):
    data = []
    async for line in response.aiter_lines():
        if line.startswith("data:"):
            data.append(line[5:].lstrip())
        elif not line and data:
            raw = "\n".join(data)
            data = []
            if raw != "[DONE]":
                yield json.loads(raw)
    if data and "\n".join(data) != "[DONE]":
        yield json.loads("\n".join(data))


class HTTPProvider(LLMProvider):
    def __init__(self, key: str, base: str):
        self.key, self.base = key, base

    def client(self):
        return httpx.AsyncClient(
            timeout=httpx.Timeout(get_settings().provider_timeout, connect=10),
            follow_redirects=False,
            trust_env=False,
        )


class MockProvider(LLMProvider):
    async def get_available_models(self):
        return ["mock-standard", "mock-creative"]

    def input_bound(self, messages):
        return sum(math.ceil(len(m["content"].encode()) / 4) + 4 for m in messages)

    async def stream(self, model, messages, max_output, temperature):
        if model not in await self.get_available_models():
            raise ProviderError("model_unavailable", "Demo-модель не найдена", True)
        prompt = next((m["content"] for m in reversed(messages) if m["role"] == "user"), "")
        reply = (
            "**Демонстрационный ответ CompanyAI**\n\nЭто MockProvider, а не настоящая LLM.\n\n"
            + ("Творческий подход: " if model == "mock-creative" else "Ваш запрос: ")
            + prompt
            + "\n\n1. Уточните цель и ожидаемый результат.\n2. Разбейте задачу на проверяемые шаги.\n3. Сравните результат с критериями.\n\nВы можете подключить реальную модель в настройках провайдеров."
        )
        # Deterministic examples for the built-in delivery exercise, visibly labelled.
        if prompt.startswith(
            "Клиент просит перенести доставку на пятницу. Напиши ответ до 50 слов."
        ):
            sample = (
                "Добрый день! Уточните, пожалуйста, удобное время доставки в пятницу. "
                "Мы проверим доступные интервалы на складе и вернёмся с подтверждением."
                if model == "mock-standard"
                else "Здравствуйте! В пятницу вам удобнее получить заказ утром или после обеда? "
                "Уточню у склада, получится ли перенести доставку, и сразу напишу вам."
            )
            reply = "**Демо · готовый пример ответа**\n\n" + sample
        # Mock token = four UTF-8 bytes; the limit is strict even for Cyrillic.
        reply = reply.encode()[: max_output * 4].decode("utf-8", errors="ignore")
        for offset in range(0, len(reply), 12):
            await asyncio.sleep(0.015)
            yield LLMEvent(text=reply[offset : offset + 12])
        yield LLMEvent(
            input_tokens=self.input_bound(messages),
            output_tokens=math.ceil(len(reply.encode()) / 4),
            exact=True,
        )


class OpenAIProvider(HTTPProvider):
    def headers(self):
        return {"Authorization": f"Bearer {self.key}"}

    async def get_available_models(self):
        async with self.client() as client:
            r = await client.get(f"{self.base}/models", headers=self.headers())
            await check_response(r)
            return sorted(m["id"] for m in r.json()["data"])

    async def stream(self, model, messages, max_output, temperature):
        body = {
            "model": model,
            "messages": messages,
            "stream": True,
            "max_completion_tokens": max_output,
            "stream_options": {"include_usage": True},
        }
        if temperature is not None:
            body["temperature"] = temperature
        async with (
            self.client() as client,
            client.stream(
                "POST", f"{self.base}/chat/completions", headers=self.headers(), json=body
            ) as r,
        ):
            await check_response(r)
            async for part in sse_json(r):
                if part.get("error"):
                    raise ProviderError("provider_error", "Ошибка потокового ответа")
                for choice in part.get("choices", []):
                    text = choice.get("delta", {}).get("content")
                    if text:
                        yield LLMEvent(text=text)
                if usage := part.get("usage"):
                    yield LLMEvent(
                        input_tokens=usage["prompt_tokens"],
                        output_tokens=usage["completion_tokens"],
                        exact=True,
                    )


class AnthropicProvider(HTTPProvider):
    def headers(self):
        return {"x-api-key": self.key, "anthropic-version": "2023-06-01"}

    async def get_available_models(self):
        models, after = [], None
        async with self.client() as client:
            for _ in range(20):
                r = await client.get(
                    f"{self.base}/models",
                    headers=self.headers(),
                    params={"limit": 100, **({"after_id": after} if after else {})},
                )
                await check_response(r)
                data = r.json()
                models.extend(m["id"] for m in data["data"])
                if not data.get("has_more"):
                    break
                after = data["last_id"]
        return sorted(models)

    async def stream(self, model, messages, max_output, temperature):
        body = {
            "model": model,
            "system": "\n".join(m["content"] for m in messages if m["role"] == "system"),
            "messages": [m for m in messages if m["role"] != "system"],
            "max_tokens": max_output,
            "stream": True,
        }
        if temperature is not None:
            body["temperature"] = min(temperature, 1)
        input_tokens, output_tokens = 0, 0
        async with (
            self.client() as client,
            client.stream("POST", f"{self.base}/messages", headers=self.headers(), json=body) as r,
        ):
            await check_response(r)
            async for part in sse_json(r):
                kind = part.get("type")
                if kind == "error":
                    raise ProviderError("provider_error", "Ошибка потокового ответа Claude")
                if kind == "message_start":
                    u = part["message"]["usage"]
                    input_tokens = (
                        u.get("input_tokens", 0)
                        + u.get("cache_read_input_tokens", 0)
                        + u.get("cache_creation_input_tokens", 0)
                    )
                    output_tokens = u.get("output_tokens", 0)
                if kind == "content_block_delta" and part["delta"].get("type") == "text_delta":
                    yield LLMEvent(text=part["delta"]["text"])
                if kind == "message_delta":
                    output_tokens = part.get("usage", {}).get("output_tokens", output_tokens)
                if kind == "message_stop":
                    yield LLMEvent(
                        input_tokens=input_tokens, output_tokens=output_tokens, exact=True
                    )


class GeminiProvider(HTTPProvider):
    def headers(self):
        return {"x-goog-api-key": self.key}

    async def get_available_models(self):
        models, page = [], None
        async with self.client() as client:
            for _ in range(20):
                r = await client.get(
                    f"{self.base}/models",
                    headers=self.headers(),
                    params={"pageSize": 100, **({"pageToken": page} if page else {})},
                )
                await check_response(r)
                data = r.json()
                models.extend(
                    m["name"].removeprefix("models/")
                    for m in data.get("models", [])
                    if "generateContent" in m.get("supportedGenerationMethods", [])
                )
                page = data.get("nextPageToken")
                if not page:
                    break
        return sorted(models)

    async def stream(self, model, messages, max_output, temperature):
        config = {"maxOutputTokens": max_output}
        if temperature is not None:
            config["temperature"] = temperature
        body = {
            "contents": [
                {
                    "role": "model" if m["role"] == "assistant" else "user",
                    "parts": [{"text": m["content"]}],
                }
                for m in messages
                if m["role"] != "system"
            ],
            "systemInstruction": {
                "parts": [
                    {"text": "\n".join(m["content"] for m in messages if m["role"] == "system")}
                ]
            },
            "generationConfig": config,
        }
        # Thinking tokens count toward the quota; reserve a separate conservative allowance.
        async with (
            self.client() as client,
            client.stream(
                "POST",
                f"{self.base}/models/{model.removeprefix('models/')}:streamGenerateContent",
                params={"alt": "sse"},
                headers=self.headers(),
                json=body,
            ) as r,
        ):
            await check_response(r)
            final_usage = None
            async for part in sse_json(r):
                if part.get("error"):
                    raise ProviderError("provider_error", "Ошибка потокового ответа Gemini")
                for candidate in part.get("candidates", []):
                    for item in candidate.get("content", {}).get("parts", []):
                        if item.get("text") and not item.get("thought"):
                            yield LLMEvent(text=item["text"])
                if usage := part.get("usageMetadata"):
                    final_usage = usage
            if final_usage:
                prompt = final_usage.get("promptTokenCount", 0)
                total = final_usage.get(
                    "totalTokenCount",
                    prompt
                    + final_usage.get("candidatesTokenCount", 0)
                    + final_usage.get("thoughtsTokenCount", 0),
                )
                yield LLMEvent(
                    input_tokens=prompt, output_tokens=max(0, total - prompt), exact=True
                )


class OllamaProvider(HTTPProvider):
    async def get_available_models(self):
        async with self.client() as client:
            r = await client.get(f"{self.base}/api/tags")
            await check_response(r)
            return sorted(m["name"] for m in r.json()["models"])

    async def stream(self, model, messages, max_output, temperature):
        options = {"num_predict": max_output}
        if temperature is not None:
            options["temperature"] = temperature
        async with (
            self.client() as client,
            client.stream(
                "POST",
                f"{self.base}/api/chat",
                json={
                    "model": model,
                    "messages": messages,
                    "stream": True,
                    "options": options,
                    "think": False,
                },
            ) as r,
        ):
            await check_response(r)
            async for line in r.aiter_lines():
                if not line:
                    continue
                part = json.loads(line)
                if part.get("error"):
                    raise ProviderError("provider_error", "Ошибка Ollama")
                if text := part.get("message", {}).get("content"):
                    yield LLMEvent(text=text)
                if part.get("done") and "prompt_eval_count" in part:
                    yield LLMEvent(
                        input_tokens=part["prompt_eval_count"],
                        output_tokens=part.get("eval_count", 0),
                        exact=True,
                    )


PROVIDERS = {
    "openai": OpenAIProvider,
    "anthropic": AnthropicProvider,
    "gemini": GeminiProvider,
    "ollama": OllamaProvider,
}


def make_provider(credential) -> LLMProvider:
    from app.security.crypto import decrypt

    if credential.provider == "mock":
        return MockProvider()
    base = validate_base(credential.provider, credential.base_url)
    return PROVIDERS[credential.provider](decrypt(credential.encrypted_api_key), base)
