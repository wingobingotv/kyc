"""Writes down what someone said, on this machine. It is never told what the words should be: a hint would find itself."""

import io
import math
import wave
from dataclasses import dataclass
from pathlib import Path
from threading import Lock

import av
import numpy as np
from faster_whisper import WhisperModel
from numpy.typing import NDArray

RATE = 16_000
Sound = NDArray[np.float32]


class BadMedia(ValueError):
    """The bytes are not a sound or video file that can be read."""


@dataclass(frozen=True)
class Spoken:
    text: str
    confidence: float | None
    model: str


def sound_of(data: bytes) -> Sound:
    """The sound of a recording, mono. Empty when it has none."""
    # faster-whisper's own reader does not work with this version of PyAV.
    parts = [np.zeros(0, np.float32)]
    try:
        with av.open(io.BytesIO(data), mode="r") as file:
            if not file.streams.audio:
                return parts[0]
            to_mono = av.AudioResampler(format="flt", layout="mono", rate=RATE)
            for frame in file.decode(audio=0):
                parts += [np.asarray(f.to_ndarray(), np.float32).ravel() for f in to_mono.resample(frame)]
            parts += [np.asarray(f.to_ndarray(), np.float32).ravel() for f in to_mono.resample(None)]
    except (av.FFmpegError, ValueError) as err:
        raise BadMedia from err
    return np.concatenate(parts)


def as_wav(sound: Sound) -> bytes:
    out = io.BytesIO()
    with wave.open(out, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(RATE)
        w.writeframes((np.clip(sound, -1, 1) * 32767).astype("<i2").tobytes())
    return out.getvalue()


class Speech:
    """Persian has a model of its own: the general one gets about every fifth Persian word wrong."""

    def __init__(self, models: Path) -> None:
        self._folder = models
        self._loaded: dict[str, WhisperModel] = {}
        self._lock = Lock()

    def write(self, sound: Sound, language: str) -> Spoken:
        name = "nava" if language == "fa" else "whisper"
        # One at a time: each run takes all the processors it is given.
        with self._lock:
            model = self._loaded.get(name) or self._loaded.setdefault(name, WhisperModel(str(self._folder / name), device="cpu", compute_type="int8", local_files_only=True))
            parts, _ = model.transcribe(sound, language=language, beam_size=5, without_timestamps=True, condition_on_previous_text=False, vad_filter=len(sound) > 28 * RATE)
            found = [p for p in parts if p.no_speech_prob < 0.8 or p.avg_logprob > -0.7]
        if not found:
            return Spoken("", None, MODEL_NAMES[name])
        return Spoken(" ".join(p.text.strip() for p in found), math.exp(sum(p.avg_logprob for p in found) / len(found)), MODEL_NAMES[name])


MODEL_NAMES = {"nava": "Nimruz/Nava-ct2@f13b8604 int8", "whisper": "whisper-large-v3-turbo@0a363e91 int8"}
