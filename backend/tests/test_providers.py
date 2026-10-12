import json

import httpx
import pytest

from app.llm.providers import AnthropicProvider, GeminiProvider, OllamaProvider, OpenAIProvider


def sse(*parts):
    return "".join("data: " + json.dumps(p) + "\n\n" for p in parts)


@pytest.mark.parametrize("kind", ["openai", "anthropic", "gemini", "ollama"])
async def test_adapters_stream_and_normalize_usage(kind, monkeypatch):
    payloads = {
        "openai": sse(
            {"choices": [{"delta": {"content": "Hello"}}]},
            {"choices": [], "usage": {"prompt_tokens": 7, "completion_tokens": 3}},
        ),
        "anthropic": sse(
            {
                "type": "message_start",
                "message": {
                    "usage": {"input_tokens": 5, "cache_read_input_tokens": 2, "output_tokens": 1}
                },
            },
            {"type": "content_block_delta", "delta": {"type": "text_delta", "text": "Hello"}},
            {"type": "message_delta", "usage": {"output_tokens": 3}},
            {"type": "message_stop"},
        ),
        "gemini": sse(
            {
                "candidates": [{"content": {"parts": [{"text": "Hello"}]}}],
                "usageMetadata": {
                    "promptTokenCount": 7,
                    "candidatesTokenCount": 2,
                    "thoughtsTokenCount": 1,
                    "totalTokenCount": 10,
                },
            }
        ),
        "ollama": json.dumps({"message": {"content": "Hello"}, "done": False})
        + "\n"
        + json.dumps({"done": True, "prompt_eval_count": 7, "eval_count": 3})
        + "\n",
    }
    providers = {
        "openai": OpenAIProvider,
        "anthropic": AnthropicProvider,
        "gemini": GeminiProvider,
        "ollama": OllamaProvider,
    }

    async def handle(request):
        body = json.loads(request.content)
        assert body.get("stream", True)
        if kind == "openai":
            assert body["max_completion_tokens"] == 32 and body["stream_options"]["include_usage"]
            assert "temperature" not in body
        if kind == "anthropic":
            assert body["system"] == "System" and body["messages"][0]["role"] == "user"
        if kind == "gemini":
            assert body["contents"][1]["role"] == "model"
            assert body["generationConfig"]["maxOutputTokens"] == 32
            assert "key=" not in str(request.url)
        return httpx.Response(
            200, content=payloads[kind], headers={"Content-Type": "text/event-stream"}
        )

    provider = providers[kind]("secret-for-test", "https://provider.example/v1")
    monkeypatch.setattr(
        provider, "client", lambda: httpx.AsyncClient(transport=httpx.MockTransport(handle))
    )
    result, usage = await provider.generate(
        "model-id",
        [
            {"role": "system", "content": "System"},
            {"role": "user", "content": "Hi"},
            {"role": "assistant", "content": "Past"},
            {"role": "user", "content": "Again"},
        ],
        32,
        None,
    )
    assert result == "Hello" and usage.exact
    assert usage.input_tokens == 7 and usage.output_tokens == 3
