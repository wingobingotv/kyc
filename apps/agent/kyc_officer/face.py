"""The officer's face: an outside service that turns the officer's voice into a moving picture.

The service gets a ticket to a room of its own, where nobody else can send, and the officer's sound. It never enters the
call, so it cannot hear the user or read the captions. Another service needs only the three methods of `Face`.
"""

import asyncio
import contextlib
import logging
import secrets
from collections.abc import Awaitable, Callable
from datetime import UTC, datetime
from typing import Any, Protocol, cast

import aiohttp
import httpx2 as httpx
from livekit import rtc
from livekit.agents import AgentSession, APIStatusError
from livekit.agents.utils import aio, wait_for_track_publication
from livekit.agents.voice.io import AudioOutput
from livekit.plugins.liveavatar import AvatarSession
from livekit.plugins.liveavatar.api import DEFAULT_API_URL, LiveAvatarAPI

from .api import CallOver, FaceEnd, OfficerApi, Showing, Ticket

log = logging.getLogger("kyc_officer")

# The name in the service's ticket, made by the API.
IDENTITY = "face"
Enter = Callable[[Ticket], Awaitable[rtc.Room]]
APPEARS_WITHIN = 15.0
# A service that takes the sound and plays nothing would leave the user with a silent picture.
STARTS_SPEAKING_WITHIN = 8.0
STOPS_SPEAKING_WITHIN = 60.0
STOPS_WITHIN = 5.0


class Face(Protocol):
    async def start(self, ticket: Ticket, room: rtc.Room, session: AgentSession[None]) -> AudioOutput:
        """Lets the service join its room. The result takes the officer's voice once the picture is there."""

    async def gone(self) -> None:
        """Returns when the service has stopped by itself."""

    async def stop(self) -> None:
        """Ends the service's session, which costs money by the minute. Also after a start that failed."""


# ---- LiveAvatar


class _Seat:
    """Stands in for the session's output, because the plugin moves the sound before there is a picture."""

    def __init__(self, session: AgentSession[None]) -> None:
        self.on, self.off, self.emit = session.on, session.off, session.emit
        self.output = self
        self.sound: AudioOutput | None = None

    def replace_audio_tail(self, sound: AudioOutput) -> None:
        self.sound = sound


class _Api(LiveAvatarAPI):
    """Sends our ticket instead of the plugin's own, which could also listen."""

    def __init__(self, key: str, url: str, ticket: Ticket, http: aiohttp.ClientSession) -> None:
        super().__init__(key, api_url=url, session=http)
        self._ticket = ticket
        self.open: tuple[str, str] | None = None

    async def create_streaming_session(self, *, livekit_url: str, livekit_token: str, **rest: Any) -> dict[str, Any]:
        created = await super().create_streaming_session(livekit_url=self._ticket.url, livekit_token=self._ticket.provider_token, **rest)
        self.open = created["data"]["session_id"], created["data"]["session_token"]
        return created

    async def stop_streaming_session(self, session_id: str, session_token: str) -> dict[str, Any]:
        stopped = await super().stop_streaming_session(session_id, session_token)
        self.open = None
        return stopped


class LiveAvatarFace:
    def __init__(self, key: str, avatar_id: str, *, sandbox: bool = False, url: str = DEFAULT_API_URL) -> None:
        self._key, self._url = key, url
        self._avatar = AvatarSession(avatar_id=avatar_id, api_key=key, is_sandbox=sandbox, avatar_participant_identity=IDENTITY)
        self._api: _Api | None = None
        self._http: aiohttp.ClientSession | None = None

    async def start(self, ticket: Ticket, room: rtc.Room, session: AgentSession[None]) -> AudioOutput:
        self._http = aiohttp.ClientSession()
        self._avatar._api = self._api = _Api(self._key, self._url, ticket, self._http)
        seat = _Seat(session)
        # The plugin signs a ticket too. With this secret it opens nothing, should it ever be sent.
        await self._avatar.start(cast(AgentSession[Any], seat), room, livekit_url=ticket.url, livekit_api_key="unused", livekit_api_secret=secrets.token_hex(32))
        if not seat.sound:
            raise RuntimeError("the plugin has no output for the sound")
        return seat.sound

    async def gone(self) -> None:
        if task := self._avatar._main_atask:
            await asyncio.wait({task})

    async def stop(self) -> None:
        # Closing the plugin does not end the service's session. Closing its messages does.
        self._avatar._msg_ch.close()
        if task := self._avatar._main_atask:
            await asyncio.wait({task}, timeout=STOPS_WITHIN)
            task.cancel()
            await asyncio.wait({task}, timeout=STOPS_WITHIN)
            if task.done() and not task.cancelled() and (error := task.exception()):
                log.warning("face service stopped: %s", type(error).__name__)
        if self._api and self._api.open:
            try:
                await asyncio.wait_for(self._api.stop_streaming_session(*self._api.open), STOPS_WITHIN)
            except Exception as error:
                log.warning("face service not told to stop: %s", type(error).__name__)
        await self._avatar.aclose()
        if self._http:
            await self._http.close()


# ---- When the voice comes from the face, and when from the call


async def join(url: str, ticket: Ticket) -> rtc.Room:
    """The officer watches the face's room, to know whether the picture is there. It receives no media."""
    room = rtc.Room()
    await room.connect(url, ticket.officer_token, rtc.RoomOptions(auto_subscribe=False))
    return room


def _why(error: Exception) -> str:
    """What the service says, for example that the account has no credits. Never an answer that repeats a ticket."""
    if not isinstance(error, APIStatusError):
        return type(error).__name__
    said = str(error.body)[:300]
    return f"HTTP {error.status_code} {'(not shown)' if 'eyJ' in said else said}"


async def _silent(sound: AudioOutput) -> None:
    """Returns when a sentence was sent, but does not begin or does not end."""
    begun = ended = 0
    begin_wait = end_wait = 0.0

    def on_begin(_: object) -> None:
        nonlocal begun
        begun = sound.captured_playout_segments

    def on_end(_: object) -> None:
        nonlocal begun, ended
        begun = ended = sound.captured_playout_segments

    sound.on("playback_started", on_begin)
    sound.on("playback_finished", on_end)
    step = STARTS_SPEAKING_WITHIN / 20
    while begin_wait < STARTS_SPEAKING_WITHIN and end_wait < STOPS_SPEAKING_WITHIN:
        await asyncio.sleep(step)
        sent = sound.captured_playout_segments
        begin_wait = begin_wait + step if sent > begun else 0
        end_wait = end_wait + step if sent > ended else 0


async def _left(room: rtc.Room) -> None:
    """Returns when the picture is no longer in the room."""
    left = asyncio.Event()

    def unpublished(publication: rtc.RemoteTrackPublication, _: rtc.RemoteParticipant) -> None:
        if publication.kind == rtc.TrackKind.KIND_VIDEO:
            left.set()

    def disconnected(*_: object) -> None:
        left.set()

    room.on("track_unpublished", unpublished)
    room.on("disconnected", disconnected)

    def someone(guest: rtc.RemoteParticipant) -> None:
        if guest.identity == IDENTITY:
            left.set()

    room.on("participant_disconnected", someone)
    if not room.isconnected() or IDENTITY not in room.remote_participants:
        return
    await left.wait()


class Stage:
    """The voice moves to the face when the picture is there, at the next pause, and back to the call when the picture goes."""

    def __init__(self, api: OfficerApi, session: AgentSession[None], make: Callable[[], Face] | None, enter: Enter | None, again: Callable[[], None]) -> None:
        self._api = api
        self._session = session
        self._make = make
        self._enter = enter
        self._again = again
        self._last = 0
        self._showing: asyncio.Task[None] | None = None
        self._tasks: set[asyncio.Task[None]] = set()
        self._settled = asyncio.Event()

    def want(self, face: Showing | None) -> None:
        """What the API says should be seen now. Asked again and again; only a change does something."""
        if face is None:
            self._drop()
        elif face.number > self._last:
            self._drop()
            self._last = face.number
            self._settled.clear()
            self._showing = asyncio.create_task(self._show(face))
            self._tasks.add(self._showing)
            self._showing.add_done_callback(self._tasks.discard)

    def _drop(self) -> None:
        if self._showing:
            self._showing.cancel()
            self._showing = None

    async def settled(self, within: float) -> bool:
        """Whether it is known now if the face speaks: it does, or it has failed. Waits for that a little."""
        with contextlib.suppress(TimeoutError):
            await asyncio.wait_for(self._settled.wait(), within)
        return self._settled.is_set()

    async def close(self) -> None:
        self._drop()
        if self._tasks:
            await asyncio.wait(self._tasks, timeout=2 * STOPS_WITHIN)

    async def _pause(self) -> None:
        while speech := self._session.current_speech:
            await speech.wait_for_playout()
            await asyncio.sleep(0.05)

    async def _show(self, wanted: Showing) -> None:
        reason: FaceEnd | None = "PROVIDER_FAILURE"
        face: Face | None = None
        room: rtc.Room | None = None
        home: AudioOutput | None = None
        try:
            if not self._make or not self._enter:
                raise RuntimeError("OFFICER_FACE is not set for the officer")
            face = self._make()
            async with asyncio.timeout(APPEARS_WITHIN):
                ticket = await self._api.face()
                room = await self._enter(ticket)
                sound = await face.start(ticket, room, self._session)
                await wait_for_track_publication(room, identity=IDENTITY, kind=rtc.TrackKind.KIND_VIDEO)
            ends = [asyncio.ensure_future(end) for end in (_left(room), face.gone(), _silent(sound))]
            try:
                async with asyncio.timeout((wanted.ends_at - datetime.now(UTC)).total_seconds()):
                    # Moving it in the middle of a sentence would cut the sentence.
                    await self._pause()
                    home = self._move(sound)
                    self._settled.set()
                    await asyncio.wait(ends, return_when=asyncio.FIRST_COMPLETED)
            except TimeoutError:
                reason = "TIME_LIMIT"
                with contextlib.suppress(TimeoutError):
                    await asyncio.wait_for(self._pause(), STARTS_SPEAKING_WITHIN)
            finally:
                await aio.cancel_and_wait(*ends)
        except asyncio.CancelledError:
            # The user or the API took the face away, so the API knows.
            reason = None
            raise
        except Exception as error:
            log.warning("no face: %s", _why(error))
        finally:
            if self._showing is asyncio.current_task():
                self._showing = None
                self._settled.set()
            if home:
                cut = self._session.current_speech is not None
                self._session.output.replace_audio_tail(home)
                if cut:
                    self._again()
            if reason:
                log.info("face ended: %s", reason)
                with contextlib.suppress(CallOver, httpx.HTTPError):
                    await self._api.face_ended(wanted.number, reason)
            if face:
                await face.stop()
            if room:
                await room.disconnect()

    def _move(self, sound: AudioOutput) -> AudioOutput:
        """Returns where the voice went before."""
        last = self._session.output.audio
        if not last:
            raise RuntimeError("the call has no sound")
        while last.next_in_chain:
            last = last.next_in_chain
        self._session.output.replace_audio_tail(sound)
        return last
