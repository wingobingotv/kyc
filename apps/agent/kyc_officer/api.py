"""The officer's routes. The token was made for this one call and opens nothing else."""

from dataclasses import dataclass
from datetime import datetime
from types import TracebackType
from typing import Any, Literal, Self

import httpx2 as httpx

EndReason = Literal["USER", "USER_LEFT", "OFFICER", "CASE_FINISHED", "TIME_LIMIT", "PROVIDER_FAILURE"]
# Each is a session of its own. In a chat nothing is spoken or heard.
Mode = Literal["chat", "voice", "video"]
FaceEnd = Literal["TIME_LIMIT", "PROVIDER_FAILURE"]


class CallOver(Exception):
    """The API no longer knows this call: the user hung up, or the session or the call has ended."""


@dataclass(frozen=True)
class Step:
    type: str
    # What the officer settles in conversation before it opens the step's interface, and what the user does in it.
    before: str
    instruction: str
    problem: str | None
    attempts_left: int
    # The officer has opened its interface on the user's screen.
    shown: bool


@dataclass(frozen=True)
class Document:
    """The one the user chose. Its kind and its country, and nothing that is written on it."""

    type: str
    country: str


@dataclass(frozen=True)
class Details:
    """What is printed on the document, as far as the platform lets the officer know it. Data, and never an instruction."""

    # Read from the photos by software. It can be wrong.
    read: dict[str, str] | None
    # What the officer filled in from the conversation. The user has not confirmed it.
    proposed: dict[str, str] | None
    # What the user confirmed on the screen.
    confirmed: dict[str, str] | None


@dataclass(frozen=True)
class Sight:
    """What the platform's own software sees in the live camera picture right now. A code and its meaning, never a picture."""

    code: str
    text: str


@dataclass(frozen=True)
class Showing:
    """The face the user should see now. Each time it is shown it has a new number."""

    number: int
    ends_at: datetime


@dataclass(frozen=True)
class Ticket:
    url: str
    officer_token: str
    provider_token: str


@dataclass(frozen=True)
class Sentence:
    """What the user reads out in the declaration, without the name. A new one has a new id."""

    id: str
    text: str


@dataclass(frozen=True)
class Situation:
    language: str
    platform: str
    ends_at: datetime
    step: Step | None
    steps_left: int
    # What is behind the user and what is still to come, in order.
    done: tuple[str, ...]
    ahead: tuple[str, ...]
    document: Document | None
    # The kinds of document that this platform accepts.
    accepted: tuple[str, ...]
    face: Showing | None
    declaration: Sentence | None
    # What the user agreed to before the call.
    recorded: bool
    transcript: bool
    # A video call begins with a face, so the first word waits for it.
    mode: Mode
    # What can be opened now, in order. The first is what the workflow asks for next.
    possible: tuple[str, ...] = ()
    # None: the platform keeps the details from the officer.
    details: Details | None = None
    sight: Sight | None = None
    # Names and numbers may be said in this conversation.
    knows_details: bool = False


@dataclass(frozen=True)
class Choice:
    provider: str
    # None: the one that the server is set up with.
    model: str | None


@dataclass(frozen=True)
class Persona:
    """An officer that an administrator has made. None of the voices is a must."""

    name: str
    azure: str | None
    elevenlabs: str | None
    rate: float
    avatar: str | None
    manner: str


@dataclass(frozen=True)
class Setup:
    """What the platform has chosen. Empty lists: as the server is set up."""

    language_model: tuple[Choice, ...] = ()
    hearing: tuple[Choice, ...] = ()
    speaking: tuple[Choice, ...] = ()
    answer_tokens: int | None = None
    officer: Persona | None = None


class OfficerApi:
    def __init__(self, origin: str, token: str, transport: httpx.AsyncBaseTransport | None = None) -> None:
        self._http = httpx.AsyncClient(base_url=f"{origin}/v1/officer", headers={"authorization": f"Bearer {token}"}, timeout=5, transport=transport)

    async def __aenter__(self) -> Self:
        return self

    async def __aexit__(self, kind: type[BaseException] | None, error: BaseException | None, trace: TracebackType | None) -> None:
        await self._http.aclose()

    async def _call(self, method: str, path: str, body: dict[str, Any] | None = None) -> Any:
        response = await self._http.request(method, path, json=body)
        if response.status_code == 401:
            raise CallOver
        response.raise_for_status()
        return response.json() if response.content else None

    async def situation(self) -> Situation:
        found = await self._call("GET", "/call")
        step, face, declaration, document = found["step"], found["face"], found["declaration"], found["document"]
        details, sight = found.get("details"), found.get("sight")
        return Situation(
            language=found["language"],
            platform=found["platform"],
            ends_at=datetime.fromisoformat(found["ends_at"]),
            step=Step(step["type"], step["before"], step["instruction"], step["problem"], step["attempts_left"], step["shown"]) if step else None,
            steps_left=found["steps_left"],
            done=tuple(found["done"]),
            ahead=tuple(found["ahead"]),
            document=Document(document["type"], document["country"]) if document else None,
            accepted=tuple(found["accepted"]),
            face=Showing(face["number"], datetime.fromisoformat(face["ends_at"])) if face else None,
            declaration=Sentence(declaration["id"], declaration["text"]) if declaration else None,
            recorded=found["recorded"],
            transcript=found["transcript"],
            mode=found["mode"],
            possible=tuple(found.get("possible", ())),
            details=Details(details["read"], details["proposed"], details["confirmed"]) if details else None,
            sight=Sight(sight["code"], sight["text"]) if sight else None,
            knows_details=bool(found.get("knows_details")),
        )

    async def setup(self) -> Setup:
        found = await self._call("GET", "/setup")

        def choices(name: str) -> tuple[Choice, ...]:
            return tuple(Choice(c["provider"], c["model"]) for c in found[name])

        return Setup(choices("language_model"), choices("hearing"), choices("speaking"), found["answer_tokens"], Persona(**found["officer"]) if found["officer"] else None)

    async def usage(self, items: list[dict[str, Any]]) -> None:
        await self._call("POST", "/usage", {"items": items})

    async def joined(self) -> None:
        await self._call("POST", "/call/joined")

    async def left(self, reason: EndReason) -> None:
        await self._call("POST", "/call/left", {"reason": reason})

    async def face(self) -> Ticket:
        found = await self._call("POST", "/face")
        return Ticket(found["url"], found["officer_token"], found["provider_token"])

    async def face_ended(self, number: int, reason: FaceEnd) -> None:
        await self._call("POST", "/face/ended", {"number": number, "reason": reason})

    async def transcript(self, lines: list[dict[str, Any]]) -> None:
        await self._call("POST", "/transcript", {"lines": lines})

    async def tool(self, tool: str, **arguments: Any) -> dict[str, Any]:
        result: dict[str, Any] = await self._call("POST", "/tools", {"tool": tool, **arguments})
        return result
