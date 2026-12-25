import multiprocessing
import runpy

import pytest
from livekit.agents import AgentServer, cli

SETTINGS = {"KYC_API_ORIGIN": "http://api:8080", "OFFICER_SPEECH": "elevenlabs", "ELEVEN_API_KEY": "k", "OFFICER_LLM": "openai", "OPENAI_API_KEY": "k", "OPENAI_BASE_URL": "https://llm.test/v1", "OPENAI_MODEL": "m", "OFFICER_FACE": ""}


def test_a_call_can_start_in_its_own_process(monkeypatch: pytest.MonkeyPatch) -> None:
    """The media server's library hands the call's function to a new process, which has to find it by its name."""
    started: list[AgentServer] = []
    for name, value in SETTINGS.items():
        monkeypatch.setenv(name, value)

    def run_app(server: AgentServer) -> None:
        started.append(server)
        process = multiprocessing.get_context("spawn").Process(target=repr, args=(server._entrypoint_fnc,))
        process.start()
        process.join(60)
        assert process.exitcode == 0

    monkeypatch.setattr(cli, "run_app", run_app)
    runpy.run_module("kyc_officer", run_name="__main__", alter_sys=True)
    assert len(started) == 1
