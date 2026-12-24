"""What was said, sent line by line while the call goes on. Only when the user agreed to it."""

import asyncio
import logging
from datetime import UTC, datetime
from typing import Any

import httpx2 as httpx
from livekit.agents import ConversationItemAddedEvent, llm

from .api import CallOver, OfficerApi
from .text import without_numbers

log = logging.getLogger("kyc_officer")
TRIES = 3
AGAIN_AFTER = 1.0
LAST_WORDS = 3.0


def line(message: llm.ChatMessage) -> dict[str, Any] | None:
    """The clock of this machine is also the one the recorder's start is given in, so both fit together."""
    speaker = {"user": "user", "assistant": "officer"}.get(message.role)
    text = without_numbers(" ".join(c for c in message.content if isinstance(c, str)) if speaker == "user" else message.text_content or "", "•••").strip()
    if not speaker or not text:
        return None
    start = message.metrics.get("started_speaking_at") or message.created_at
    end = max(start, message.metrics.get("stopped_speaking_at") or start)
    said = {"speaker": speaker, "started_at": _time(start), "ended_at": _time(end), "text": text[:4000]}
    sure = message.transcript_confidence
    return said if sure is None or speaker == "officer" else {**said, "confidence": min(1.0, max(0.0, sure))}


def _time(seconds: float) -> str:
    return datetime.fromtimestamp(seconds, UTC).isoformat()


class Transcript:
    """One line after the other, in the background: a slow or broken API must never disturb the conversation."""

    def __init__(self, api: OfficerApi) -> None:
        self._api = api
        self._lines: asyncio.Queue[dict[str, Any]] = asyncio.Queue()
        self._sending = asyncio.create_task(self._send())

    def heard(self, event: ConversationItemAddedEvent) -> None:
        if isinstance(event.item, llm.ChatMessage) and (said := line(event.item)):
            self._lines.put_nowait(said)

    async def _send(self) -> None:
        while True:
            said = await self._lines.get()
            try:
                for left in reversed(range(TRIES)):
                    try:
                        await self._api.transcript([said])
                        break
                    except httpx.HTTPError as error:
                        # Refused is refused. Only a connection or a server in trouble is worth another try.
                        refused = isinstance(error, httpx.HTTPStatusError) and error.response.status_code < 500
                        if refused or not left:
                            log.error("a line of the transcript was lost: %s", type(error).__name__)
                            break
                        await asyncio.sleep(AGAIN_AFTER)
            except CallOver:
                pass
            finally:
                self._lines.task_done()

    async def close(self) -> None:
        """Before the call is reported as over: after that the API takes nothing more."""
        try:
            await asyncio.wait_for(self._lines.join(), LAST_WORDS)
        except TimeoutError:
            log.error("the end of the transcript was lost")
        self._sending.cancel()
