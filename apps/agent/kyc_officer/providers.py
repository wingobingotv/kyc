"""Speech and language services. The environment has the keys and the usual order; the platform can choose another order,
other models and other voices for each call. The next service takes over when one fails."""

import os
import tomllib
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from livekit.agents import NOT_GIVEN, llm, stt, tts
from livekit.plugins import azure, elevenlabs, google, openai

from .api import Choice, Setup
from .face import Face, LiveAvatarFace

VOICES: dict[str, dict[str, dict[str, Any]]] = tomllib.loads(Path(__file__).with_name("voices.toml").read_text("utf-8"))

SERVER = Setup()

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


def _chosen(s: Settings, wanted: Sequence[Choice], usual: tuple[str, ...], usable: Callable[[Choice], bool]) -> list[Choice]:
    """The platform's services in its order, as far as this server has keys for them. Otherwise the server's own order."""

    def ready(c: Choice) -> bool:
        needs = _NEEDS.get(c.provider, ("",))
        return all(s.env.get(key) for key in needs if not (c.model and key.endswith("_MODEL"))) and usable(c)

    return [c for c in wanted if ready(c)] or [c for c in (Choice(name, None) for name in usual) if ready(c)]


def ears(s: Settings, language: str, setup: Setup = SERVER) -> stt.STT[Any]:
    def one(c: Choice) -> stt.STT[Any]:
        if c.provider == "azure":
            return azure.STT(speech_key=s.env["AZURE_SPEECH_KEY"], speech_region=s.env["AZURE_SPEECH_REGION"], language=VOICES[language]["azure"]["locale"])
        # enable_logging=False asks for no storage of the speech. ElevenLabs grants it only to enterprise plans.
        return elevenlabs.STT(api_key=s.env["ELEVEN_API_KEY"], model=c.model or "scribe_v3_live", language_code=language, enable_logging=False)

    found = [one(c) for c in _chosen(s, setup.hearing, s.speech, lambda _: True)]
    return found[0] if len(found) == 1 else stt.FallbackAdapter(found)


def voice(s: Settings, language: str, setup: Setup = SERVER) -> tts.TTS[Any]:
    who, usual = setup.officer, VOICES[language]
    eleven = (who and who.elevenlabs) or usual["elevenlabs"]["voice"]

    def one(c: Choice) -> tts.TTS[Any]:
        if c.provider == "azure":
            # The name of an Azure voice begins with its locale: fa-IR-DilaraNeural.
            name, locale = (who.azure, "-".join(who.azure.split("-")[:2])) if who and who.azure else (usual["azure"]["voice"], usual["azure"]["locale"])
            return azure.TTS(speech_key=s.env["AZURE_SPEECH_KEY"], speech_region=s.env["AZURE_SPEECH_REGION"], voice=name, language=locale, prosody=azure.tts.ProsodyConfig(rate=float(who.rate if who else usual["azure"]["rate"])))
        # The two other values are ElevenLabs' own defaults. It takes a speed only together with them, and only from 0.8 to 1.2.
        how = elevenlabs.VoiceSettings(stability=0.5, similarity_boost=0.75, speed=min(1.2, max(0.8, who.rate))) if who and who.rate != 1 else NOT_GIVEN
        return elevenlabs.TTS(api_key=s.env["ELEVEN_API_KEY"], model=c.model or "eleven_v4_turbo", voice_id=eleven, language=language, enable_logging=False, voice_settings=how)

    found = [one(c) for c in _chosen(s, setup.speaking, s.speech, lambda c: c.provider != "elevenlabs" or bool(eleven))]
    # `sticky`: a voice that changes back and forth within a call sounds like two people.
    return found[0] if len(found) == 1 else tts.FallbackAdapter(found, sticky=True)


def mind(s: Settings, setup: Setup = SERVER) -> llm.LLM[Any]:
    most = setup.answer_tokens

    def one(c: Choice) -> llm.LLM[Any]:
        if c.provider == "google":
            return google.LLM(model=c.model or s.env["GOOGLE_MODEL"], api_key=s.env["GOOGLE_API_KEY"], temperature=0.4, max_output_tokens=most or NOT_GIVEN)
        # Any service with OpenAI's interface, for example Qwen.
        return openai.LLM(model=c.model or s.env["OPENAI_MODEL"], api_key=s.env["OPENAI_API_KEY"], base_url=s.env["OPENAI_BASE_URL"], temperature=0.4, max_completion_tokens=most or NOT_GIVEN)

    found = [one(c) for c in _chosen(s, setup.language_model, s.models, lambda _: True)]
    return found[0] if len(found) == 1 else llm.FallbackAdapter(found)


def face(s: Settings, setup: Setup = SERVER) -> Callable[[], Face] | None:
    """Makes a new face each time one is shown. None: calls have a voice only."""
    if not s.face:
        return None
    avatar = (setup.officer and setup.officer.avatar) or s.env["LIVEAVATAR_AVATAR_ID"]
    return lambda: LiveAvatarFace(s.env["LIVEAVATAR_API_KEY"], avatar, sandbox=s.env.get("LIVEAVATAR_SANDBOX") == "true")
