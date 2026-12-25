"""One call, from its start to its end. Each one runs in its own process.

This cannot be in __main__.py: a new process does not load that file again, and would not find `entrypoint`."""

import asyncio
import json
import logging
import os
from functools import partial
from typing import Any

import httpx2 as httpx
from livekit import rtc
from livekit.agents import AgentServer, AgentSession, AutoSubscribe, CloseEvent, ErrorEvent, JobContext

from .api import CallOver, EndReason, OfficerApi
from .face import join
from .officer import Officer, listening
from .providers import ears, face, mind, settings, voice
from .transcript import Transcript
from .usage import count, tell_usage

log = logging.getLogger("kyc_officer")
USER_ARRIVES_WITHIN = 60
# Must match CHANGED in apps/api/src/adapters/rooms.ts.
CHANGED = "kyc.changed"

config = settings()
server = AgentServer(num_idle_processes=1)


async def hold(ctx: JobContext, api: OfficerApi, resumed: bool = False, after_break: bool = False) -> EndReason | None:
    now, setup = await api.situation(), await api.setup()
    chat = now.mode == "chat"
    officer = Officer(api, now, face(config, setup) if now.mode == "video" else None, partial(join, os.environ["LIVEKIT_URL"]), setup.officer, resumed, after_break)
    session: AgentSession[None] = (
        # Only the language model: no speech service hears or says anything in a chat. `manual`: there is no sound to find
        # a turn in, and the library's own choice would be a detector in LiveKit's cloud.
        AgentSession(llm=mind(config, setup), turn_handling={"turn_detection": "manual"}, user_away_timeout=None)
        if chat
        else AgentSession(
            stt=ears(config, officer.language, setup),
            llm=mind(config, setup),
            tts=voice(config, officer.language, setup),
            # "adaptive" interruptions and the turn detector would send speech to LiveKit's cloud.
            turn_handling={"turn_detection": "vad", "endpointing": {"min_delay": 0.6, "max_delay": 3.0}, "interruption": {"mode": "vad", "min_duration": 0.5}},
            user_away_timeout=None,
        )
    )
    ended: asyncio.Future[EndReason] = asyncio.get_running_loop().create_future()

    def end(reason: EndReason) -> None:
        if not ended.done():
            ended.set_result(reason)

    def failed(event: ErrorEvent) -> None:
        # Every configured service has failed. A silent officer is worse than none: the user goes on without it.
        if not getattr(event.error, "recoverable", True):
            log.error("speech or language service failed: %s", type(getattr(event.error, "error", event.error)).__name__)
            end("PROVIDER_FAILURE")

    def closed(event: CloseEvent) -> None:
        end("PROVIDER_FAILURE" if event.error else "USER_LEFT")

    def left(_: rtc.RemoteParticipant) -> None:
        end("USER_LEFT")

    def told(packet: rtc.DataPacket) -> None:
        # The API says that the user has done something, and nothing about what: the officer asks. Whoever writes in a chat
        # may send data too, so only what has no sender counts: that is what a server sends.
        if packet.topic == CHANGED and packet.participant is None:
            officer.look()

    transcript = Transcript(api) if now.transcript else None
    if transcript:
        session.on("conversation_item_added", transcript.heard)
    session.on("error", failed)
    session.on("close", closed)
    ctx.room.on("participant_disconnected", left)
    ctx.room.on("data_received", told)

    await ctx.connect(auto_subscribe=AutoSubscribe.SUBSCRIBE_NONE if chat else AutoSubscribe.AUDIO_ONLY)
    try:
        await asyncio.wait_for(ctx.wait_for_participant(), USER_ARRIVES_WITHIN)
    except TimeoutError:
        return "USER_LEFT"
    await session.start(
        officer,
        room=ctx.room,
        # Nobody in the room may steer the session. `record` would send the call to LiveKit's cloud:
        # when the user agreed to a recording, our own recorder makes it, beside this process.
        room_options=listening(chat),
        session_host=False,
        record=False,
    )
    await api.joined()

    attending = asyncio.create_task(officer.attend(session))
    counting = asyncio.create_task(count(api, session))
    either: set[asyncio.Future[Any]] = {attending, ended}
    try:
        await asyncio.wait(either, return_when=asyncio.FIRST_COMPLETED)
        return attending.result() if attending.done() else ended.result()
    finally:
        attending.cancel()
        counting.cancel()
        # It still has to end the face's session, which costs money by the minute.
        await asyncio.wait({attending})
        await session.aclose()
        await tell_usage(api, session)
        if transcript:
            await transcript.close()


@server.rtc_session(agent_name="kyc-officer")
async def entrypoint(ctx: JobContext) -> None:
    brief = json.loads(ctx.job.metadata)
    async with OfficerApi(config.api_origin, brief["token"]) as api:
        reason: EndReason | None = "PROVIDER_FAILURE"
        try:
            reason = await hold(ctx, api, bool(brief.get("resumed")), bool(brief.get("after_break")))
        except CallOver:
            reason = None
        finally:
            log.info("call ended: %s", reason or "by the API")
            if reason:
                try:
                    await asyncio.shield(api.left(reason))
                except (CallOver, httpx.HTTPError):
                    pass
            ctx.shutdown()
