"""The engine's address inside the network. Only the API calls it, with a shared token, and only `/healthz` is open.

Pictures and sound arrive in the request and are gone when it is answered: nothing is written to disk or to the log.
"""

import base64
import binascii
import hmac
import io
import json
import logging
import os
from collections.abc import AsyncIterator, Callable
from contextlib import asynccontextmanager
from dataclasses import asdict
from datetime import date
from pathlib import Path
from typing import Any, get_args

import onnxruntime as ort
from anyio import CapacityLimiter, to_thread
from PIL import Image as Pillow
from starlette.applications import Starlette
from starlette.requests import Request
from starlette.responses import JSONResponse, Response
from starlette.routing import Route

from . import VERSION
from .documents import Documents
from .faces import BadImage, Faces, Image, decode
from .people import THRESHOLDS, Action, People
from .speech import BadMedia, Speech, as_wav, sound_of

log = logging.getLogger("kyc_engine")

# A 12 MB video and a 12 MB picture, as base64.
MAX_BODY = 34 * 1024 * 1024
# A frame of the live picture is small. A larger one would take the time that the next one needs.
MAX_FRAME_SIDE = 1280

Body = dict[str, Any]


class BadRequest(ValueError):
    """The API sent something this service does not know."""


def raw(body: Body, name: str) -> bytes:
    try:
        return base64.b64decode(body[name], validate=True)
    except (KeyError, TypeError, binascii.Error) as err:
        raise BadRequest(name) from err


def image(body: Body, name: str) -> Image:
    return decode(raw(body, name))


def text(body: Body, name: str, allowed: tuple[str, ...] | None = None) -> str:
    value = body.get(name)
    if not isinstance(value, str) or len(value) > 40 or (allowed and value not in allowed):
        raise BadRequest(name)
    return value


def software(data: bytes) -> str | None:
    """The program that last saved the picture, when the file says so."""
    try:
        with Pillow.open(io.BytesIO(data)) as picture:
            return str(picture.getexif().get(305) or "") or None
    except (OSError, ValueError, SyntaxError, Pillow.DecompressionBombError):
        return None


class Engine:
    def __init__(self, models: Path) -> None:
        ort.disable_telemetry_events()
        self.faces = Faces(models)
        self.documents = Documents(models, self.faces)
        self.people = People(models, self.faces)
        self.speech = Speech(models)

    def document(self, body: Body) -> Body:
        data = raw(body, "image")
        try:
            today = date.fromisoformat(text(body, "today"))
        except ValueError as err:
            raise BadRequest("today") from err
        return asdict(self.documents.read(decode(data), text(body, "country"), text(body, "kind"), text(body, "side", ("front", "back")), today, software(data)))

    def compare(self, body: Body) -> Body:
        return asdict(self.people.compare(image(body, "first"), image(body, "second"), body.get("second_is_sheet") is True))

    def movement(self, body: Body) -> Body:
        action: Any = text(body, "action", get_args(Action))
        return asdict(self.people.moved(image(body, "sheet"), action, image(body, "reference") if body.get("reference") else None))

    def genuine(self, body: Body) -> Body:
        return asdict(self.people.genuine(image(body, "image")))

    def declaration(self, body: Body) -> Body:
        video = raw(body, "video")
        sound = sound_of(video)
        outcome, seconds = self.people.watch(video, sound, image(body, "reference") if body.get("reference") else None, body.get("look") is True)
        return {**asdict(outcome), "seconds": seconds, "sound": base64.b64encode(as_wav(sound)).decode() if len(sound) else None}

    def look(self, body: Body) -> Body:
        subject = text(body, "subject", ("front", "back", "face"))
        frame = image(body, "image")
        if max(frame.shape[:2]) > MAX_FRAME_SIDE:
            raise BadRequest("image")
        return {"sight": self.people.look(frame) if subject == "face" else self.documents.look(frame, subject)}

    def words(self, body: Body) -> Body:
        return asdict(self.speech.write(sound_of(raw(body, "sound")), text(body, "language", ("fa", "ar", "en", "fr"))))


def create_app(token: str, make: Callable[[], Engine]) -> Starlette:
    if len(token) < 32:
        raise SystemExit("ENGINE_TOKEN needs at least 32 characters")
    engine: list[Engine] = []
    # Each picture takes every processor it can get. More at once only makes all of them slow.
    turns = CapacityLimiter(2)
    # Looks at live pictures have a turn of their own, so that they never hold up a check. One that finds it taken is
    # not made at all: by the time it could be, the picture has changed.
    looks = CapacityLimiter(1)

    @asynccontextmanager
    async def ready(_: Starlette) -> AsyncIterator[None]:
        engine.append(await to_thread.run_sync(make))
        yield
        engine.clear()

    def answer(work: Callable[[Engine, Body], Body]) -> Callable[[Request], Any]:
        async def handle(request: Request) -> Response:
            if not hmac.compare_digest(request.headers.get("authorization", "").encode(), f"Bearer {token}".encode()):
                return JSONResponse({"error": "UNAUTHORIZED"}, 401)
            length = request.headers.get("content-length", "")
            if not length.isdigit() or int(length) > MAX_BODY:
                return JSONResponse({"error": "TOO_LARGE"}, 413)
            try:
                body = json.loads(await request.body())
                if not isinstance(body, dict):
                    raise BadRequest("body")
                if work is Engine.look and not looks.available_tokens:
                    return JSONResponse({"sight": None})
                result = await to_thread.run_sync(work, engine[0], body, limiter=looks if work is Engine.look else turns)
            except (BadImage, BadMedia):
                return JSONResponse({"error": "UNREADABLE_FILE"}, 422)
            except ValueError as err:
                # From the request, or from a library that could not handle the picture. The kind of error only: messages can quote content.
                log.warning("refused %s: %s", request.url.path, type(err).__name__)
                return JSONResponse({"error": "BAD_REQUEST"}, 400)
            except Exception as err:
                log.error("failed %s: %s", request.url.path, type(err).__name__)
                return JSONResponse({"error": "FAILED"}, 500)
            return JSONResponse({**result, "engine": f"kyc-engine {VERSION}", "thresholds": THRESHOLDS})

        return handle

    async def health(_: Request) -> Response:
        return JSONResponse({"status": "ok", "version": VERSION})

    work: dict[str, Callable[[Engine, Body], Body]] = {
        "document": Engine.document,
        "compare": Engine.compare,
        "movement": Engine.movement,
        "genuine": Engine.genuine,
        "declaration": Engine.declaration,
        "speech": Engine.words,
        "look": Engine.look,
    }
    return Starlette(routes=[Route("/healthz", health), *(Route(f"/v1/{name}", answer(f), methods=["POST"]) for name, f in work.items())], lifespan=ready)


def from_environment() -> Starlette:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
    models = Path(os.environ.get("ENGINE_MODELS", "/models"))
    return create_app(os.environ.get("ENGINE_TOKEN", ""), lambda: Engine(models))
