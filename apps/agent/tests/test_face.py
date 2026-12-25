"""The officer's face: what the outside service gets, and what happens when it fails."""

import asyncio
import base64
import json
from collections.abc import AsyncIterator, Callable
from contextlib import asynccontextmanager
from types import SimpleNamespace
from typing import Any, cast

import pytest
from aiohttp import web
from livekit import rtc
from livekit.agents import AgentSession, tts
from livekit.agents.voice.io import AudioOutput, AudioOutputCapabilities
from test_officer import GOOD, Kyc, Model, said, until

from kyc_officer import face as module
from kyc_officer import officer as officer_module
from kyc_officer.api import Ticket
from kyc_officer.face import Face, LiveAvatarFace
from kyc_officer.officer import Officer
from kyc_officer.providers import face, settings
from kyc_officer.text import LINES

RATE = 24000


@pytest.fixture(autouse=True)
def quick(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(officer_module, "LOOK_EVERY", 0.02)
    monkeypatch.setattr(officer_module, "LOOK_FOR_FACE_EVERY", 0.02)
    monkeypatch.setattr(officer_module, "FACE_ASKED_WITHIN", 0.3)
    monkeypatch.setattr(module, "APPEARS_WITHIN", 1.0)


# ---- Stand-ins


class Voice(tts.TTS[Any]):
    """A fifth of a second of sound for each sentence."""

    def __init__(self) -> None:
        super().__init__(capabilities=tts.TTSCapabilities(streaming=False), sample_rate=RATE, num_channels=1)

    def synthesize(self, text: str, *, conn_options: Any = None) -> tts.ChunkedStream:
        return Sound(tts=self, input_text=text, conn_options=conn_options)


class Sound(tts.ChunkedStream):
    async def _run(self, output_emitter: tts.AudioEmitter) -> None:
        output_emitter.initialize(request_id="1", sample_rate=RATE, num_channels=1, mime_type="audio/pcm")
        output_emitter.push(b"\x01\x02" * (RATE // 5))
        output_emitter.flush()


class Speaker(AudioOutput):
    """Plays in real time, unless it is broken."""

    def __init__(self) -> None:
        super().__init__(label="speaker", capabilities=AudioOutputCapabilities(pause=False), sample_rate=RATE)
        self.sentences = 0
        self.broken = False
        self.length = 0.0
        self.end: asyncio.TimerHandle | None = None

    async def capture_frame(self, frame: rtc.AudioFrame) -> None:
        await super().capture_frame(frame)
        if not self.length and not self.broken:
            self.on_playback_started(created_at=0)
        self.length += frame.duration

    def flush(self) -> None:
        super().flush()
        if self.length and not self.broken:
            self.end = asyncio.get_running_loop().call_later(self.length, self.done, False)

    def clear_buffer(self) -> None:
        if self.length:
            if self.end:
                self.end.cancel()
            self.done(True)

    def done(self, interrupted: bool) -> None:
        self.sentences += 1
        length, self.length, self.end = self.length, 0.0, None
        self.on_playback_finished(playback_position=length, interrupted=interrupted)


class Room(rtc.EventEmitter[Any]):
    """The face's room, as the officer sees it."""

    def __init__(self) -> None:
        super().__init__()
        self.name = "call_1_face_1"
        self.local_participant = SimpleNamespace(identity="officer", track_publications={})
        self.remote_participants: dict[str, Any] = {}
        self.connected = True

    def isconnected(self) -> bool:
        return self.connected

    def appear(self) -> None:
        picture = SimpleNamespace(kind=rtc.TrackKind.KIND_VIDEO, sid="v")
        guest = SimpleNamespace(identity="face", track_publications={"v": picture}, kind=rtc.ParticipantKind.PARTICIPANT_KIND_STANDARD)
        self.remote_participants["face"] = guest
        self.emit("participant_connected", guest)
        self.emit("track_published", picture, guest)

    def vanish(self) -> None:
        self.emit("participant_disconnected", self.remote_participants.pop("face"))

    async def disconnect(self) -> None:
        self.connected = False


class Mask:
    """Another service, to show that nothing outside its own class depends on LiveAvatar."""

    def __init__(self) -> None:
        self.speaker = Speaker()
        self.room: Room | None = None
        self.ticket: Ticket | None = None
        self.stopped = 0
        self.appears = True
        self.over = asyncio.Event()

    async def start(self, ticket: Ticket, room: rtc.Room, session: AgentSession[None]) -> AudioOutput:
        self.ticket, self.room = ticket, cast(Room, room)
        if self.appears:
            asyncio.get_running_loop().call_later(0.05, self.room.appear)
        return self.speaker

    async def gone(self) -> None:
        await self.over.wait()

    async def stop(self) -> None:
        self.stopped += 1


class Scene:
    def __init__(self, session: AgentSession[None], attending: asyncio.Task[Any], call: Speaker, rooms: list[Room], model: Model) -> None:
        self.session, self.attending, self.call, self.rooms, self.model = session, attending, call, rooms, model


@asynccontextmanager
async def scene(kyc: Kyc, make: Callable[[], Face] | None) -> AsyncIterator[Scene]:
    rooms: list[Room] = []

    async def enter(ticket: Ticket) -> rtc.Room:
        assert ticket.officer_token == "officer-ticket"
        rooms.append(Room())
        return cast(rtc.Room, rooms[-1])

    call, model = Speaker(), Model()
    async with kyc.api() as api:
        officer = Officer(api, await api.situation(), make, enter)
        session: AgentSession[None] = AgentSession(llm=model, tts=Voice(), vad=None)
        session.output.audio = call
        await session.start(officer, record=False)
        attending = asyncio.create_task(officer.attend(session))
        try:
            yield Scene(session, attending, call, rooms, model)
        finally:
            attending.cancel()
            await asyncio.wait({attending})
            await session.aclose()
    assert all(not room.connected for room in rooms)


async def speak(on: Scene, sound: Speaker) -> None:
    before = sound.sentences
    # What was already waiting comes first.
    await on.session.say("Hello.")
    assert sound.sentences > before and not sound.length


async def appeared(on: Scene) -> None:
    def moved() -> bool:
        last = on.session.output.audio
        while last and last.next_in_chain:
            last = last.next_in_chain
        return last is not on.call

    await until(moved)


# ---- What the service gets


class LiveAvatar:
    """The service's side of its interface. Keeps every word it was sent."""

    def __init__(self) -> None:
        self.requests: list[tuple[str, dict[str, Any]]] = []
        self.messages: list[dict[str, Any]] = []
        self.headers: list[str] = []
        self.socket: web.WebSocketResponse | None = None
        self.picture: Callable[[], None] = lambda: None
        self.url = ""
        self.refusal = ""

    async def post(self, request: web.Request) -> web.Response:
        self.requests.append((request.path, await request.json()))
        self.headers.append(str(request.headers))
        if self.refusal:
            return web.json_response({"code": 4000, "data": None, "message": self.refusal}, status=422)
        return web.json_response({"code": 100, "data": {"session_id": "s1", "session_token": "t1", "ws_url": f"{self.url}/ws"}})

    async def talk(self, request: web.Request) -> web.WebSocketResponse:
        self.socket = socket = web.WebSocketResponse()
        await socket.prepare(request)
        await socket.send_json({"type": "session.state_updated", "state": "connected"})
        self.picture()
        async for message in socket:
            self.messages.append(json.loads(message.data))
            if self.messages[-1]["type"] == "agent.speak":
                await socket.send_json({"type": "agent.speak_started"})
            elif self.messages[-1]["type"] == "agent.speak_end":
                await socket.send_json({"type": "agent.speak_ended"})
        return socket

    def paths(self) -> list[str]:
        return [path for path, _ in self.requests]


@asynccontextmanager
async def liveavatar() -> AsyncIterator[LiveAvatar]:
    service = LiveAvatar()
    app = web.Application()
    app.router.add_get("/ws", service.talk)
    app.router.add_post("/{what}", service.post)
    runner = web.AppRunner(app)
    await runner.setup()
    site = web.TCPSite(runner, "127.0.0.1", 0)
    await site.start()
    service.url = f"http://127.0.0.1:{runner.addresses[0][1]}"
    try:
        yield service
    finally:
        await runner.cleanup()


async def test_the_service_gets_our_ticket_and_the_officers_voice_and_nothing_else() -> None:
    kyc = Kyc()
    kyc.show()
    async with liveavatar() as service, scene(kyc, lambda: LiveAvatarFace("key", "avatar-1", url=service.url)) as on:
        service.picture = lambda: on.rooms[-1].appear()
        await appeared(on)
        await on.session.run(user_input="شمارهٔ من ۰۰۱۲۳۴۵۶۷۸ هست و می‌ترسم")
        await on.session.say("Hello.")
        kyc.step = None
        assert await on.attending == "CASE_FINISHED"
    # The ticket is the one the API made for the face's own room, where nobody else can send.
    assert service.requests[0] == ("/token", {"mode": "LITE", "avatar_id": "avatar-1", "is_sandbox": False, "livekit_config": {"livekit_room": "call_1_face_1", "livekit_url": "wss://rtc.test", "livekit_client_token": "provider-ticket"}})
    assert service.paths() == ["/token", "/start", "/stop"]
    # Sound and signals. No words, no name, no step, no key of ours.
    assert {m["type"] for m in service.messages} <= {"agent.speak", "agent.speak_end", "agent.start_listening", "agent.stop_listening", "agent.interrupt", "session.keep_alive"}
    assert all(set(m) <= {"type", "event_id", "audio"} for m in service.messages)
    assert {base64.b64decode(m["audio"])[:4] for m in service.messages if "audio" in m} == {b"\x01\x02\x01\x02"}
    everything = json.dumps([service.requests, service.messages], ensure_ascii=False) + "".join(service.headers)
    for word in ("WingoBingo", "DOCUMENT_FRONT", "۰۰۱۲", "می‌ترسم", "secret", "officer-ticket", "Hello"):
        assert word not in everything


async def test_the_paid_session_ends_also_when_the_call_ends_early_or_the_connection_breaks() -> None:
    kyc = Kyc()
    kyc.show()
    async with liveavatar() as service, scene(kyc, lambda: LiveAvatarFace("key", "avatar-1", url=service.url)) as on:
        # The service has a session, but its picture never comes.
        await until(lambda: bool(kyc.face_ended))
        await until(lambda: service.paths() == ["/token", "/start", "/stop"])
        kyc.show(2)
        service.picture = lambda: on.rooms[-1].appear()
        await appeared(on)
        assert service.socket
        await service.socket.close()
        await until(lambda: len(kyc.face_ended) == 2)
        await until(lambda: service.paths().count("/stop") == 2)
        await speak(on, on.call)
        assert not on.attending.done()


async def test_a_service_that_refuses_is_no_reason_to_end_the_call() -> None:
    kyc = Kyc()
    kyc.show()
    async with scene(kyc, lambda: LiveAvatarFace("key", "avatar-1", url="http://127.0.0.1:9")) as on:
        await until(lambda: kyc.face_ended == [{"number": 1, "reason": "PROVIDER_FAILURE"}])
        await speak(on, on.call)
        assert not on.attending.done()


@pytest.mark.parametrize(("refusal", "shown"), [("Input token needs canSubscribe", "HTTP 422"), ("Bad token eyJhbGciOi.secret", "HTTP 422 (not shown)")])
async def test_the_log_says_why_the_service_refused(refusal: str, shown: str, caplog: pytest.LogCaptureFixture) -> None:
    kyc = Kyc()
    kyc.show()
    async with liveavatar() as service, scene(kyc, lambda: LiveAvatarFace("key", "avatar-1", url=service.url)) as on:
        service.refusal = refusal
        await until(lambda: kyc.face_ended == [{"number": 1, "reason": "PROVIDER_FAILURE"}])
        await speak(on, on.call)
    line = next(r.getMessage() for r in caplog.records if r.getMessage().startswith("no face"))
    assert shown in line
    assert (refusal in line) == ("eyJ" not in refusal)


# ---- When the voice moves


async def test_a_call_that_begins_with_a_face_has_its_first_word_from_the_face() -> None:
    kyc, mask = Kyc(), Mask()
    kyc.face_first = True
    async with scene(kyc, lambda: mask) as on:
        # The page asks for the face a moment after it has joined.
        await asyncio.sleep(0.1)
        assert said(on.session) == [] and not on.session.input.audio_enabled
        kyc.show()
        await until(lambda: mask.speaker.sentences == 2)
        assert said(on.session)[0].startswith(LINES["fa"].opening[:4]) and on.session.input.audio_enabled
        assert on.call.sentences == 0 and not on.call.length
    assert kyc.face_ended == []


@pytest.mark.parametrize("why", ["never asked for", "never appears", "taken away"])
async def test_it_does_not_wait_for_ever(why: str) -> None:
    kyc, mask = Kyc(), Mask()
    kyc.face_first, mask.appears = True, False
    if why != "never asked for":
        kyc.show()
    async with scene(kyc, lambda: mask) as on:
        if why == "taken away":
            await until(lambda: mask.ticket is not None)
            kyc.face = None
        await until(lambda: on.call.sentences == 2)
        assert on.session.input.audio_enabled and mask.speaker.sentences == 0
        assert not on.attending.done()


async def test_the_wait_ends_with_the_call() -> None:
    kyc = Kyc()
    kyc.face_first = True
    async with scene(kyc, lambda: Mask()) as on:
        kyc.over = True
        assert await on.attending is None
        assert said(on.session) == []


async def test_it_begins_in_the_call_and_moves_between_two_sentences() -> None:
    kyc, mask = Kyc(), Mask()
    kyc.show()
    async with scene(kyc, lambda: mask) as on:
        await appeared(on)
        assert said(on.session)[0] == LINES["fa"].opening.format(me=LINES["fa"].me.format(platform="WingoBingo"), recording=LINES["fa"].not_recorded)
        assert on.call.sentences >= 1 and mask.speaker.sentences == 0 and not on.call.length
        assert mask.ticket and mask.ticket.provider_token == "provider-ticket"
        await speak(on, mask.speaker)
    assert mask.stopped == 1 and kyc.face_ended == []


@pytest.mark.parametrize("how", ["left", "disconnected", "stopped"])
async def test_the_voice_comes_back_when_the_face_fails(how: str) -> None:
    kyc, mask = Kyc(), Mask()
    kyc.show()
    async with scene(kyc, lambda: mask) as on:
        await appeared(on)
        asked = len(on.model.shown)
        on.session.say("A sentence that is cut off.")
        await until(lambda: mask.speaker.length > 0)
        room = on.rooms[0]
        {"left": room.vanish, "disconnected": lambda: room.emit("disconnected", 1), "stopped": mask.over.set}[how]()
        await until(lambda: kyc.face_ended == [{"number": 1, "reason": "PROVIDER_FAILURE"}])
        # It says again what was lost, in the call, and the step is still the same.
        await until(lambda: len(on.model.shown) == asked + 1)
        assert "The sound was gone" in on.model.shown[-1] and "DOCUMENT_FRONT" in on.model.shown[-1]
        await speak(on, on.call)
        assert not on.attending.done()
    assert mask.stopped == 1


async def test_a_face_that_takes_the_sound_and_says_nothing_is_taken_away(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(module, "STARTS_SPEAKING_WITHIN", 0.3)
    kyc, mask = Kyc(), Mask()
    mask.speaker.broken = True
    kyc.show()
    async with scene(kyc, lambda: mask) as on:
        await appeared(on)
        await asyncio.sleep(0.5)
        assert kyc.face_ended == []  # Nothing to say is not a failure.
        on.session.say("Hello.")
        await until(lambda: kyc.face_ended == [{"number": 1, "reason": "PROVIDER_FAILURE"}])
        await speak(on, on.call)


async def test_no_picture_no_move() -> None:
    kyc, mask = Kyc(), Mask()
    mask.appears = False
    kyc.show()
    async with scene(kyc, lambda: mask) as on:
        await until(lambda: kyc.face_ended == [{"number": 1, "reason": "PROVIDER_FAILURE"}])
        await until(lambda: mask.stopped == 1)
        assert mask.speaker.sentences == 0
        await speak(on, on.call)


async def test_an_officer_without_a_face_says_so() -> None:
    kyc = Kyc()
    kyc.show()
    async with scene(kyc, None) as on:
        await until(lambda: kyc.face_ended == [{"number": 1, "reason": "PROVIDER_FAILURE"}])
        await speak(on, on.call)


async def test_the_user_can_take_it_away_and_bring_it_back() -> None:
    kyc = Kyc()
    masks: list[Mask] = []

    def make() -> Face:
        masks.append(Mask())
        return masks[-1]

    async with scene(kyc, make) as on:
        for number in (1, 2):
            kyc.show(number)
            await until(lambda n=number: len(masks) == n)  # type: ignore[misc]
            await appeared(on)
            await speak(on, masks[-1].speaker)
            kyc.face = None
            await until(lambda: masks[-1].stopped == 1)
            await speak(on, on.call)
        assert not on.attending.done()
    # The API took it away itself, so there is nothing to report.
    assert kyc.face_ended == [] and [m.stopped for m in masks] == [1, 1]


async def test_it_goes_when_its_time_is_up() -> None:
    kyc, mask = Kyc(), Mask()
    kyc.show(seconds=1.5)
    async with scene(kyc, lambda: mask) as on:
        await appeared(on)
        await until(lambda: kyc.face_ended == [{"number": 1, "reason": "TIME_LIMIT"}])
        await speak(on, on.call)
        assert not on.attending.done()
    assert mask.stopped == 1


async def test_the_face_is_a_matter_of_configuration() -> None:
    assert face(settings(GOOD)) is None
    make = face(settings({**GOOD, "OFFICER_FACE": "liveavatar", "LIVEAVATAR_API_KEY": "k", "LIVEAVATAR_AVATAR_ID": "a"}))
    assert make and isinstance(make(), LiveAvatarFace)
