"""The officer: it leads the verification, opens and closes what the user sees, and sometimes has a face."""

import asyncio
import contextlib
import logging
import re
import time
from collections import deque
from collections.abc import AsyncIterable, Callable
from datetime import UTC, datetime, timedelta
from typing import Any, Literal

import httpx2 as httpx
from livekit import rtc
from livekit.agents import Agent, AgentSession, ModelSettings, StopResponse, ToolError, function_tool, llm, room_io

from .api import CallOver, EndReason, OfficerApi, Persona, Situation, Step
from .face import Enter, Face, Stage
from .prompt import instructions
from .text import LINES, for_model, for_voice, short

log = logging.getLogger("kyc_officer")

LOOK_EVERY = 1.5
# While the user waits for the face, each second counts.
LOOK_FOR_FACE_EVERY = 0.3
# The user's page asks for the face as soon as it is in the call. If it has not by then, the officer begins by voice.
FACE_ASKED_WITHIN = 5.0
# The API shuts the officer out at the limit, so the goodbye has to be over by then.
GOODBYE_TIME = timedelta(seconds=20)
# About half a minute without the API. By then the officer no longer knows what is on the screen.
MAX_MISSES = 20
# The user sees only the officer until it opens something. If it has not and nobody says a word for this long, it goes on
# by itself. Writing takes longer than speaking.
QUIET = 20.0
QUIET_IN_CHAT = 45.0
# For each step. After that it waits: the user may have gone to fetch the document.
MAX_NUDGES = 2

# Of a typed message. The page allows less.
MESSAGE_LENGTH = 1000
# Each message is a request to the language model. Nobody types more than this in a minute.
MESSAGES_A_MINUTE = 12

Topic = Literal["why", "documents", "privacy", "face_check", "duration", "result", "decline", "safety"]
Kind = Literal["HELP", "HUMAN_ALTERNATIVE", "PRIVATE_CONCERN"]
StepName = Literal["DEVICE_CHECK", "DOCUMENT_SELECTION", "DOCUMENT_FRONT", "DOCUMENT_BACK", "DOCUMENT_ANALYSIS", "ACTIVE_LIVENESS", "PASSIVE_LIVENESS", "VIDEO_DECLARATION"]
# As the API takes them. Anything else that the model passes is left out: the user chooses on the screen then.
_KIND = re.compile(r"[A-Z][A-Z0-9_]{1,63}")
_COUNTRY = re.compile(r"[A-Z]{2}")

BEGIN = "Begin the verification now: say in one sentence what comes first, and lead the user to it."
GO_ON = "You were with the user a moment ago, in another form of this conversation. Go on where you were, without greeting again."
NUDGE = "It has been quiet for a while, and the user's screen still shows only you. Go on yourself: ask again for what you need, or open the interface if the user is ready."


def describe(now: Situation) -> str:
    """Where the user is, for the language model. Nothing in it is about the person."""
    step = now.step
    if step is None:
        return "Everything is done."
    parts = [f"Done so far: {', '.join(now.done)}." if now.done else "Nothing is done yet.", f"After this one: {', '.join(now.ahead)}." if now.ahead else "This is the last one."]
    if now.document:
        parts.append(f"The user's document: {now.document.type}, issued by {now.document.country}.")
    if step.shown:
        parts.append(f"The interface of {step.type} is open on the user's screen. {step.instruction}")
    else:
        accepted = f" Accepted kinds: {', '.join(now.accepted)}." if step.type == "DOCUMENT_SELECTION" else ""
        parts.append(f"Next is {step.type}. Nothing is open on the user's screen: they see only you. {step.before}{accepted} Then open it with open_step.")
    if step.problem:
        parts.append(f"The last attempt was not accepted: {step.problem} Attempts left: {step.attempts_left}.")
    return " ".join(parts)


def _turn(before: Step | None, now: Situation) -> str:
    """What has just happened, and what the officer is to make of it."""
    if before is None or now.step is None or before.type == now.step.type:
        return "Tell the user kindly what to do differently, in one or two sentences."
    if before.type in now.done:
        return f"The user has just finished {before.type}. Say so in a few words, and go straight on with what is next."
    # A check has sent the user back. Nothing was finished, so nothing is praised.
    return "This has to be done before the verification can go on. Say so kindly, and lead the user to it."


def _matter(step: Step | None) -> tuple[str, str | None, int] | None:
    """What the officer reacts to. Not whether the interface is open: only the officer itself opens and closes it."""
    return (step.type, step.problem, step.attempts_left) if step else None


def typed(clock: Callable[[], float] = time.monotonic) -> Callable[[AgentSession[None], room_io.TextInputEvent], None]:
    """What the user writes in a chat. It waits its turn: nothing the officer is writing is cut off, and no message is lost."""
    times: deque[float] = deque(maxlen=MESSAGES_A_MINUTE)

    def take(session: AgentSession[None], event: room_io.TextInputEvent) -> None:
        text, now = event.text.strip()[:MESSAGE_LENGTH], clock()
        if not text or (len(times) == MESSAGES_A_MINUTE and now - times[0] < 60):
            return
        times.append(now)
        session.generate_reply(user_input=text)

    return take


def listening(chat: bool) -> room_io.RoomOptions:
    """In a chat the officer reads and writes, and no sound goes either way. In a call nobody in the room may type to it."""
    if chat:
        return room_io.RoomOptions(text_input=room_io.TextInputOptions(text_input_cb=typed()), audio_input=False, audio_output=False, video_input=False, close_on_disconnect=False)
    return room_io.RoomOptions(text_input=False, video_input=False, close_on_disconnect=False)


class Officer(Agent):
    def __init__(self, api: OfficerApi, now: Situation, face: Callable[[], Face] | None = None, enter: Enter | None = None, who: Persona | None = None, resumed: bool = False) -> None:
        self.language = short(now.language)
        # Nothing is spoken or heard in a chat. Everything else is the same officer.
        self.chat = now.mode == "chat"
        super().__init__(instructions=instructions(self.language, now.platform, who.name if who else None, who.manner if who else "", self.chat))
        self._name = who.name if who else None
        self._api = api
        self._now = now
        self._ends_at = now.ends_at
        self._voice = for_voice(self.language)
        self._platform = now.platform
        self._recorded = now.recorded
        self._face_first = now.mode == "video"
        # The user only changed between chat, voice and video, or came back. A recorded call still begins with the words that say so.
        self._returning = resumed and not now.recorded
        self._resumed = resumed
        self._stop = asyncio.Event()
        self._wake = asyncio.Event()
        self._active = time.monotonic()
        self._nudges = 0
        self._face = face
        self._enter = enter
        self._leaving = False
        self._read_out: str | None = None

    def line(self, name: Literal["opening", "finished", "time_up", "goodbye"]) -> str:
        lines = LINES[self.language]
        if name == "opening" and self._returning:
            return lines.again.format(platform=self._platform)
        text: str = getattr(lines, f"chat_{name}" if self.chat and name != "finished" else name)
        me = (lines.named if self._name else lines.me).format(name=self._name, platform=self._platform)
        return text.format(me=me, platform=self._platform, recording=lines.recorded if self._recorded else lines.not_recorded)

    # ---- Text on its way to the model and to the voice

    def llm_node(self, chat_ctx: llm.ChatContext, tools: list[llm.Tool], model_settings: ModelSettings) -> Any:
        return Agent.default.llm_node(self, for_model(chat_ctx), tools, model_settings)

    def tts_node(self, text: AsyncIterable[str], model_settings: ModelSettings) -> AsyncIterable[rtc.AudioFrame]:
        async def spoken() -> AsyncIterable[str]:
            async for part in text:
                yield part.translate(self._voice)

        return Agent.default.tts_node(self, spoken(), model_settings)

    # ---- Tools. The API checks and records each one.

    async def _use(self, tool: str, **arguments: str) -> dict[str, Any]:
        try:
            return await self._api.tool(tool, **arguments)
        except CallOver:
            self._stop.set()
            raise StopResponse from None
        except httpx.HTTPError:
            raise ToolError("This is not available at the moment. The user can continue on the screen.") from None

    @function_tool
    async def get_current_step(self) -> dict[str, Any]:
        """How far the user is: what is done, what is next and whether its interface is open, what the user does in it, and what was wrong with the last attempt."""
        return await self._use("get_current_step")

    @function_tool
    async def open_step(self, step: StepName, document: str | None = None, country: str | None = None) -> dict[str, Any]:
        """Open the interface of the step that is next on the user's screen. Only there can the user do the step. It closes by itself when the step is done.

        Args:
            step: the step that is next, as you were told it
            document: only for DOCUMENT_SELECTION: the kind of document the user named, one of the accepted kinds
            country: only for DOCUMENT_SELECTION: the country that issued it, as two capital letters, for example IR, AF, TR, DE
        """
        said = {"document": (document or "").strip().upper().replace(" ", "_"), "country": (country or "").strip().upper()}
        return await self._use("open_step", step=step, **{name: value for name, value in said.items() if (_KIND if name == "document" else _COUNTRY).fullmatch(value)})

    @function_tool
    async def close_step(self) -> dict[str, Any]:
        """Take the open interface off the user's screen, because they want to pause or ask something first. What they have done is kept."""
        return await self._use("close_step")

    @function_tool
    async def explain(self, topic: Topic) -> str:
        """The approved facts on one topic. Answer from this text only.

        Args:
            topic: why = why this is asked; documents = which are accepted; privacy = storage and who sees them; face_check = the face photo; duration = how long; result = who decides; decline = stopping or not wanting to; safety = being pressured
        """
        return str((await self._use("explain", topic=topic))["text"])

    @function_tool
    async def request_human_support(self, kind: Kind) -> str:
        """Ask a person at the platform to contact the user.

        Args:
            kind: HELP = stuck or wants a person; HUMAN_ALTERNATIVE = cannot or does not want to take photos; PRIVATE_CONCERN = under pressure or afraid
        """
        await self._use("request_human_support", kind=kind)
        return "Requested. A colleague will be in touch. No time can be promised."

    @function_tool
    async def end_call(self) -> None:
        """End the call because the user wants to stop."""
        await self._use("end_call")
        self._stop.set()
        raise StopResponse

    # ---- The course of the verification

    def look(self) -> None:
        """Something has changed at the API. The officer does not wait for its next look."""
        self._wake.set()

    async def _pause(self) -> bool:
        """Until something has changed, and never longer than until the next look. True: the call is to end."""
        waits = [asyncio.ensure_future(event.wait()) for event in (self._stop, self._wake)]
        try:
            await asyncio.wait(waits, timeout=LOOK_EVERY, return_when=asyncio.FIRST_COMPLETED)
        finally:
            for wait in waits:
                wait.cancel()
        self._wake.clear()
        return self._stop.is_set()

    def _quiet(self, session: AgentSession[None]) -> bool:
        return session.agent_state not in ("thinking", "speaking") and session.user_state != "speaking" and time.monotonic() - self._active >= (QUIET_IN_CHAT if self.chat else QUIET)

    async def attend(self, session: AgentSession[None]) -> EndReason | None:
        """From the opening to the end of the call. None: the API has already ended it."""
        stage = Stage(self._api, session, self._face, self._enter, lambda: self._again(session))

        def active(_: object) -> None:
            self._active = time.monotonic()

        events: tuple[Literal["agent_state_changed", "user_state_changed", "conversation_item_added"], ...] = ("agent_state_changed", "user_state_changed", "conversation_item_added")
        for event in events:
            session.on(event, active)
        try:
            return await self._watch(session, stage)
        finally:
            self._leaving = True
            for event in events:
                session.off(event, active)
            await stage.close()

    async def _await_face(self, session: AgentSession[None], stage: Stage) -> None:
        """A voice without its face, and then a face whose voice comes from elsewhere, looks broken. So the first word waits.

        It never waits for long: the stage gives up a face that does not appear, and the officer then begins by voice."""
        # Otherwise a "hello?" would be answered in the call, before the opening.
        session.input.set_audio_enabled(False)
        try:
            clock = asyncio.get_running_loop()
            asked, last_chance = False, clock.time() + FACE_ASKED_WITHIN
            while asked or clock.time() < last_chance:
                with contextlib.suppress(httpx.HTTPError):
                    now = await self._api.situation()
                    self._now = now
                    stage.want(now.face)
                    if asked and now.face is None:
                        return
                    asked = asked or now.face is not None
                if await stage.settled(LOOK_FOR_FACE_EVERY):
                    return
        finally:
            session.input.set_audio_enabled(True)

    async def _watch(self, session: AgentSession[None], stage: Stage) -> EndReason | None:
        if self._face_first:
            try:
                await self._await_face(session, stage)
            except CallOver:
                return None
        opening = session.say(self.line("opening"), allow_interruptions=False)
        if self._now.step:
            session.generate_reply(instructions=f"{describe(self._now)} {GO_ON if self._resumed else BEGIN}")
        misses = 0
        while True:
            if await self._pause():
                await opening
                return await self._leave(session, "goodbye", "OFFICER")
            try:
                now = await self._api.situation()
                misses = 0
            except CallOver:
                return None
            except httpx.HTTPError:
                misses += 1
                if misses >= MAX_MISSES:
                    return "PROVIDER_FAILURE"
                continue
            stage.want(now.face)
            if now.step is None:
                await opening
                return await self._leave(session, "finished", "CASE_FINISHED")
            if datetime.now(UTC) >= self._ends_at - GOODBYE_TIME:
                await opening
                return await self._leave(session, "time_up", "TIME_LIMIT")
            before, self._now = self._now.step, now
            if _matter(now.step) != _matter(before):
                self._nudges = 0
            if now.declaration and now.declaration.id != self._read_out:
                self._read_out = now.declaration.id
                await opening
                session.interrupt()
                # Word for word: a language model could change what somebody declares.
                session.say(LINES[self.language].declaration.format(text=now.declaration.text))
            elif _matter(now.step) != _matter(before):
                await opening
                # Whatever is being said is about something that is over.
                session.interrupt()
                session.generate_reply(instructions=f"{describe(now)} {_turn(before, now)}")
            elif not now.step.shown and self._nudges < MAX_NUDGES and self._quiet(session):
                self._nudges += 1
                session.generate_reply(instructions=f"{describe(now)} {NUDGE}")

    def _again(self, session: AgentSession[None]) -> None:
        """The face went away in the middle of a sentence, and the rest of the sentence with it."""
        if self._now.step and not self._leaving:
            session.interrupt()
            session.generate_reply(instructions=f"{describe(self._now)} The sound was gone for a moment. Continue in one or two sentences where you were, without mentioning a technical reason.")

    async def _leave(self, session: AgentSession[None], line: Literal["finished", "time_up", "goodbye"], reason: EndReason) -> EndReason:
        self._leaving = True
        await session.interrupt()
        await session.say(self.line(line), allow_interruptions=False)
        return reason
