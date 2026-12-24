"""Speech and language services. Which ones, and in which order, is configuration; the next one takes over when one fails."""

import os
import tomllib
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from livekit.agents import llm, stt, tts
from livekit.plugins import azure, elevenlabs, google, openai

from .face import Face, LiveAvatarFace

VOICES: dict[str, dict[str, dict[str, Any]]] = tomllib.loads(Path(__file__).with_name("voices.toml").read_text("utf-8"))

_NEEDS = {
    "azure": ("AZURE_SPEECH_KEY", "AZURE_SPEECH_REGION"),
    "elevenlabs": ("ELEVEN_API_KEY",),
    "liveavatar": ("LIVEAVATAR_API_KEY", "LIVEAVATAR_AVATAR_ID"),
    "google": ("GOOGLE_API_KEY", "GOOGLE_MODEL"),
    "openai": ("OPENAI_API_KEY", "OPENAI_BASE_URL", "OPENAI_MODEL"),
}


@dataclass(frozen=True)
class Settings:
    api_origin: str
    speech: tuple[str, ...]
    models: tuple[str, ...]
    face: str | None
    env: Mapping[str, str]


def settings(env: Mapping[str, str] = os.environ) -> Settings:
    """Stops the start when something is missing, instead of the first call."""

    def chosen(name: str, allowed: tuple[str, ...]) -> tuple[str, ...]:
        names = tuple(n.strip() for n in env.get(name, "").split(",") if n.strip())
        if not names or any(n not in allowed for n in names):
            raise SystemExit(f"{name} must list one or more of: {', '.join(allowed)}")
        for n in names:
            missing = [key for key in _NEEDS[n] if not env.get(key)]
            if missing:
                raise SystemExit(f"{name} contains {n}, so {' and '.join(missing)} must be set")
        return names

    if not env.get("KYC_API_ORIGIN"):
        raise SystemExit("KYC_API_ORIGIN must be set")
    speech = chosen("OFFICER_SPEECH", ("azure", "elevenlabs"))
    if speech == ("elevenlabs",) and not all(v["elevenlabs"]["voice"] for v in VOICES.values()):
        raise SystemExit("OFFICER_SPEECH is only elevenlabs, but voices.toml has languages without an ElevenLabs voice")
    return Settings(env["KYC_API_ORIGIN"], speech, chosen("OFFICER_LLM", ("google", "openai")), chosen("OFFICER_FACE", ("liveavatar",))[0] if env.get("OFFICER_FACE") else None, env)


def _order(s: Settings, first: str | None) -> list[str]:
    """The platform's choice comes first, but only among the services that this server is set up for."""
    return sorted(s.speech, key=lambda name: name != first)


def ears(s: Settings, language: str, first: str | None = None) -> stt.STT[Any]:
    def one(name: str) -> stt.STT[Any]:
        if name == "azure":
            return azure.STT(speech_key=s.env["AZURE_SPEECH_KEY"], speech_region=s.env["AZURE_SPEECH_REGION"], language=VOICES[language]["azure"]["locale"])
        # enable_logging=False asks for no storage of the speech. ElevenLabs grants it only to enterprise plans.
        return elevenlabs.STT(api_key=s.env["ELEVEN_API_KEY"], model="scribe_v3_live", language_code=language, enable_logging=False)

    found = [one(name) for name in _order(s, first)]
    return found[0] if len(found) == 1 else stt.FallbackAdapter(found)


def voice(s: Settings, language: str, first: str | None = None) -> tts.TTS[Any]:
    profile = VOICES[language]
    found: list[tts.TTS[Any]] = []
    for name in _order(s, first):
        if name == "azure":
            v = profile["azure"]
            found.append(azure.TTS(speech_key=s.env["AZURE_SPEECH_KEY"], speech_region=s.env["AZURE_SPEECH_REGION"], voice=v["voice"], language=v["locale"], prosody=azure.tts.ProsodyConfig(rate=v["rate"])))
        elif profile["elevenlabs"]["voice"]:
            found.append(elevenlabs.TTS(api_key=s.env["ELEVEN_API_KEY"], model="eleven_v4_turbo", voice_id=profile["elevenlabs"]["voice"], language=language, enable_logging=False))
    # `sticky`: a voice that changes back and forth within a call sounds like two people.
    return found[0] if len(found) == 1 else tts.FallbackAdapter(found, sticky=True)


def mind(s: Settings) -> llm.LLM[Any]:
    def one(name: str) -> llm.LLM[Any]:
        if name == "google":
            return google.LLM(model=s.env["GOOGLE_MODEL"], api_key=s.env["GOOGLE_API_KEY"], temperature=0.4)
        # Any service with OpenAI's interface, for example Qwen.
        return openai.LLM(model=s.env["OPENAI_MODEL"], api_key=s.env["OPENAI_API_KEY"], base_url=s.env["OPENAI_BASE_URL"], temperature=0.4)

    found = [one(name) for name in s.models]
    return found[0] if len(found) == 1 else llm.FallbackAdapter(found)


def face(s: Settings) -> Callable[[], Face] | None:
    """Makes a new face each time one is shown. None: calls have a voice only."""
    if not s.face:
        return None
    return lambda: LiveAvatarFace(s.env["LIVEAVATAR_API_KEY"], s.env["LIVEAVATAR_AVATAR_ID"], sandbox=s.env.get("LIVEAVATAR_SANDBOX") == "true")
