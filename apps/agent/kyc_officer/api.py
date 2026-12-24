"""The officer's four routes. The token was made for this one call and opens nothing else."""

from dataclasses import dataclass
from datetime import datetime
from types import TracebackType
from typing import Any, Literal, Self

import httpx2 as httpx

EndReason = Literal["USER", "USER_LEFT", "OFFICER", "CASE_FINISHED", "TIME_LIMIT", "PROVIDER_FAILURE"]


class CallOver(Exception):
    """The API no longer knows this call: the user hung up, or the session or the call has ended."""


@dataclass(frozen=True)
class Step:
    type: str
    instruction: str
    problem: str | None
    attempts_left: int


@dataclass(frozen=True)
class Situation:
    language: str
    platform: str
    ends_at: datetime
    step: Step | None
    steps_left: int


class OfficerApi:
    def __init__(self, origin: str, token: str, transport: httpx.AsyncBaseTransport | None = None) -> None:
        self._http = httpx.AsyncClient(base_url=f"{origin}/v1/officer", headers={"authorization": f"Bearer {token}"}, timeout=5, transport=transport)

    async def __aenter__(self) -> Self:
        return self

    async def __aexit__(self, kind: type[BaseException] | None, error: BaseException | None, trace: TracebackType | None) -> None:
        await self._http.aclose()

    async def _call(self, method: str, path: str, body: dict[str, str] | None = None) -> Any:
        response = await self._http.request(method, path, json=body)
        if response.status_code == 401:
            raise CallOver
        response.raise_for_status()
        return response.json() if response.content else None

    async def situation(self) -> Situation:
        found = await self._call("GET", "/call")
        step = found["step"]
        return Situation(
            language=found["language"],
            platform=found["platform"],
            ends_at=datetime.fromisoformat(found["ends_at"]),
            step=Step(step["type"], step["instruction"], step["problem"], step["attempts_left"]) if step else None,
            steps_left=found["steps_left"],
        )

    async def joined(self) -> None:
        await self._call("POST", "/call/joined")

    async def left(self, reason: EndReason) -> None:
        await self._call("POST", "/call/left", {"reason": reason})

    async def tool(self, tool: str, **arguments: str) -> dict[str, Any]:
        result: dict[str, Any] = await self._call("POST", "/tools", {"tool": tool, **arguments})
        return result
