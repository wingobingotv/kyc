"""What a call has used at each service. The costs are worked out elsewhere, from prices that people enter."""

import asyncio
import logging
from typing import Any

import httpx2 as httpx
from livekit.agents import AgentSession, metrics

from .api import CallOver, OfficerApi

log = logging.getLogger("kyc_officer")
COUNT_EVERY = 60


def _name(provider: str) -> str:
    """The plugins call themselves "Azure TTS", "ElevenLabs", "Gemini" or, for OpenAI's interface, the address of the server."""
    low = provider.lower()
    return next((name for sign, name in (("azure", "azure"), ("eleven", "elevenlabs"), ("gemini", "google"), ("google", "google"), ("vertex", "google")) if low.startswith(sign)), "openai")


def used(session: AgentSession[None]) -> list[dict[str, Any]]:
    """The totals of the call so far, in the units that the services bill."""
    items: list[dict[str, Any]] = []
    for u in session.usage.model_usage:
        amounts: dict[str, float] = {}
        if isinstance(u, metrics.LLMModelUsage):
            amounts = {"LLM_INPUT_TOKENS": u.input_tokens - u.input_cached_tokens, "LLM_CACHED_TOKENS": u.input_cached_tokens, "LLM_OUTPUT_TOKENS": u.output_tokens}
        elif isinstance(u, metrics.TTSModelUsage):
            amounts = {"TTS_CHARACTERS": u.characters_count}
        elif isinstance(u, metrics.STTModelUsage):
            amounts = {"STT_SECONDS": u.audio_duration}
        # Azure's plugin does not name a model.
        items += [{"provider": _name(u.provider), "model": u.model if u.model not in ("", "unknown") else "standard", "unit": unit, "amount": amount} for unit, amount in amounts.items() if amount > 0]
    return items


async def tell_usage(api: OfficerApi, session: AgentSession[None]) -> None:
    """Totals, so a message that is lost is made good by the next one. Costs are no reason to disturb a call."""
    if items := used(session):
        try:
            await api.usage(items)
        except (CallOver, httpx.HTTPError) as error:
            log.warning("usage not saved: %s", type(error).__name__)


async def count(api: OfficerApi, session: AgentSession[None]) -> None:
    while True:
        await asyncio.sleep(COUNT_EVERY)
        await tell_usage(api, session)
