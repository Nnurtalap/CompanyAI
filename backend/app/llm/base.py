from abc import ABC, abstractmethod
from collections.abc import AsyncIterator
from dataclasses import dataclass


@dataclass
class LLMEvent:
    text: str = ""
    input_tokens: int | None = None
    output_tokens: int | None = None
    exact: bool = False


class ProviderError(Exception):
    def __init__(self, code: str, message: str, rejected: bool = False):
        self.code, self.message, self.rejected = code, message, rejected
        super().__init__(message)


class LLMProvider(ABC):
    @abstractmethod
    async def stream(
        self, model: str, messages: list[dict], max_output: int, temperature: float | None
    ) -> AsyncIterator[LLMEvent]:
        yield LLMEvent()

    @abstractmethod
    async def get_available_models(self) -> list[str]: ...
    async def validate_credentials(self) -> bool:
        await self.get_available_models()
        return True

    async def generate(self, *args, **kwargs) -> tuple[str, LLMEvent]:
        text, usage = "", LLMEvent()
        async for event in self.stream(*args, **kwargs):
            text += event.text
            if event.input_tokens is not None:
                usage = event
        return text, usage

    def input_bound(self, messages: list[dict]) -> int:
        # Text-only conservative bound, including role/serialization overhead.
        return sum(2 * len(m["content"].encode("utf-8")) + 1024 for m in messages)
