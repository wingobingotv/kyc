"""What can be proved without the model files. `test_models.py` needs them."""

import base64
import io
import threading
from datetime import date
from types import SimpleNamespace
from typing import Any

import av
import cv2
import numpy as np
import pytest
from starlette.testclient import TestClient

from kyc_engine import people
from kyc_engine.app import create_app
from kyc_engine.documents import national_number
from kyc_engine.faces import Movement
from kyc_engine.measure import share
from kyc_engine.mrz import check_digit, parse
from kyc_engine.people import amount, cells, frames_of, lips_follow
from kyc_engine.speech import RATE, BadMedia, as_wav, sound_of

TODAY = date(2026, 12, 24)
# The specimens printed in ICAO 9303.
PASSPORT = ["P<UTOERIKSSON<<ANNA<MARIA<<<<<<<<<<<<<<<<<<<", "L898902C36UTO7408122F1204159ZE184226B<<<<<10"]
CARD = ["I<UTOD231458907<<<<<<<<<<<<<<<", "7408122F1204159UTO<<<<<<<<<<<6", "ERIKSSON<<ANNA<MARIA<<<<<<<<<<"]


@pytest.mark.parametrize(("lines", "kind", "number"), [(PASSPORT, "TD3", "L898902C3"), (CARD, "TD1", "D23145890")])
def test_machine_readable_lines(lines: list[str], kind: str, number: str) -> None:
    found = parse(["REPUBLIC OF UTOPIA", *lines], TODAY)
    assert found
    assert (found.kind, found.issuer, found.full_name, found.document_number, found.date_of_birth, found.expiry_date, found.failed) == (kind, "UTO", "ANNA MARIA ERIKSSON", number, "1974-08-12", "2012-04-15", ())


def test_a_changed_date_is_reported_and_not_corrected() -> None:
    found = parse([PASSPORT[0], PASSPORT[1].replace("740812", "840812")], TODAY)
    assert found and found.failed == ("date_of_birth",) and found.date_of_birth == "1984-08-12"


def test_letter_o_and_zero_are_told_apart_by_the_check_digit_only() -> None:
    number = "AO0123456"
    line = f"{number}{check_digit(number)}UTO7408122F1204159<<<<<<<<<<<<<<<0"
    misread = line.replace("AO0", "A0O", 1)
    found = parse([PASSPORT[0], misread], TODAY)
    # Several readings can fit one digit. Whatever is returned must fit it, or be reported.
    assert found and (check_digit(found.document_number) == check_digit(number) or "document_number" in found.failed)


def test_no_lines_no_result() -> None:
    assert parse(["DRIVING LICENCE", "ANNA MARIA ERIKSSON", "12.08.1974"], TODAY) is None


def test_iranian_number() -> None:
    assert national_number("0499370899")
    assert not national_number("0499370898")
    assert not national_number("1111111111")


def track(name: str, values: list[float]) -> list[Movement]:
    rest = {"yaw": 0.0, "pitch": 0.0, "jaw": 0.02, "smile": 0.02}
    return [Movement(**{**rest, name: v}) for v in values]


TURN = [0, 0, 5, 12, 20, 26, 26, 20, 8, 0]


def test_only_the_asked_movement_counts() -> None:
    left = track("yaw", [float(v) for v in TURN])
    assert amount(left, "TURN_LEFT") >= 1
    assert all(amount(left, other) < 1 for other in ("TURN_RIGHT", "LOOK_UP", "OPEN_MOUTH", "SMILE"))  # type: ignore[arg-type]
    right = track("yaw", [float(-v) for v in TURN])
    assert amount(right, "TURN_RIGHT") >= 1 > amount(right, "TURN_LEFT")


def test_shaking_the_head_answers_nothing() -> None:
    shake = track("yaw", [0, 20, 25, 10, -10, -25, -20, 0, 20, 25])
    assert amount(shake, "TURN_LEFT") == amount(shake, "TURN_RIGHT") == 0


def test_a_face_that_was_always_like_that_did_not_move() -> None:
    assert amount(track("yaw", [30.0] * 10), "TURN_LEFT") < 1
    assert amount(track("smile", [0.9] * 10), "SMILE") < 1
    assert amount(track("pitch", [15.0] * 10), "LOOK_UP") < 1


def test_sheet_is_read_in_rows() -> None:
    sheet = np.vstack([np.hstack([np.full((20, 10, 3), r * 5 + c, np.uint8) for c in range(5)]) for r in range(2)])
    assert [int(c[0, 0, 0]) for c in cells(sheet)] == list(range(10))


def recording(seconds: float = 3.0, sound: bool = True) -> bytes:
    out = io.BytesIO()
    with av.open(out, "w", format="webm") as file:
        video: Any = file.add_stream("libvpx", rate=10)
        video.cctx.width, video.cctx.height, video.cctx.pix_fmt = 64, 48, "yuv420p"
        audio: Any = file.add_stream("libopus", rate=48000) if sound else None
        for i in range(int(seconds * 10)):
            file.mux(video.encode(av.VideoFrame.from_ndarray(np.full((48, 64, 3), i * 5 % 255, np.uint8), format="bgr24")))
        file.mux(video.encode(None))
        if audio:
            tone = (np.sin(np.arange(int(seconds * 48000)) / 48000 * 2 * np.pi * 440) * 0.3).astype(np.float32)[None]
            frame = av.AudioFrame.from_ndarray(tone, format="flt", layout="mono")
            frame.sample_rate = 48000
            fifo = av.AudioFifo()
            fifo.write(frame)
            for part in fifo.read_many(960):
                file.mux(audio.encode(part))
            file.mux(audio.encode(None))
    return out.getvalue()


def test_a_recording_gives_sound_and_pictures() -> None:
    data = recording()
    sound = sound_of(data)
    assert abs(len(sound) / RATE - 3) < 0.2 and 0.1 < float(np.abs(sound).max()) < 0.5
    assert as_wav(sound)[:4] == b"RIFF"
    frames, seconds = frames_of(data)
    assert 10 <= len(frames) <= 13 and 2.8 <= seconds <= 3
    assert len(sound_of(recording(sound=False))) == 0


def test_what_is_not_a_recording() -> None:
    for read in (sound_of, frames_of):
        with pytest.raises(BadMedia):
            read(b"not a video" * 50)


def test_lips() -> None:
    seconds = 6
    voice = np.where(np.arange(seconds * RATE) % RATE < RATE * 0.7, 0.3, 0.0).astype(np.float32)
    times = [i / 4 for i in range(seconds * 4)]
    assert lips_follow(voice, [(t, 0.1 + 0.1 * (i % 3)) for i, t in enumerate(times)])
    assert not lips_follow(voice, [(t, 0.05) for t in times])


def test_rates_say_how_little_they_prove() -> None:
    assert share(0, 0) == "nothing to measure"
    assert share(0, 100).startswith("0 of 100 = 0.00%, at most 2.6")


def test_the_middle_is_nobodys_decision() -> None:
    assert 0 < people.DIFFERENT < people.SAME < 1


TOKEN = "t" * 32


class Fake:
    def __init__(self) -> None:
        self.calls = 0

    def explode(self) -> None:
        raise RuntimeError("secret content")


def client(engine: Any) -> TestClient:
    return TestClient(create_app(TOKEN, lambda: engine), raise_server_exceptions=False)


def test_only_with_the_token() -> None:
    with client(Fake()) as http:
        assert http.get("/healthz").status_code == 200
        for headers in ({}, {"authorization": "Bearer wrong"}, {"authorization": "Bearer é".encode()}):
            assert http.post("/v1/genuine", json={}, headers=headers).status_code == 401  # type: ignore[arg-type]
    with pytest.raises(SystemExit):
        create_app("short", Fake)  # type: ignore[arg-type]


def test_errors_name_the_kind_and_never_the_content(caplog: pytest.LogCaptureFixture) -> None:
    engine: Any = Fake()
    engine.people = SimpleNamespace(genuine=None, moved=None)
    headers = {"authorization": f"Bearer {TOKEN}"}
    with client(engine) as http:
        assert http.post("/v1/genuine", json={"image": "%%%"}, headers=headers).json() == {"error": "BAD_REQUEST"}
        assert http.post("/v1/genuine", content=b"[1", headers=headers).status_code == 400
        assert http.post("/v1/genuine", json={"image": base64.b64encode(b"no picture").decode()}, headers=headers).status_code == 422
        picture = base64.b64encode(b"BM").decode()
        assert http.post("/v1/movement", json={"sheet": picture, "action": "DANCE"}, headers=headers).status_code == 400
        engine.speech = SimpleNamespace(write=lambda *_: engine.explode())
        answer = http.post("/v1/speech", json={"sound": base64.b64encode(as_wav(np.zeros(RATE, np.float32))).decode(), "language": "fa"}, headers=headers)
        assert answer.status_code == 500 and answer.json() == {"error": "FAILED"}
    assert "secret content" not in caplog.text


def frame(side: int = 64) -> str:
    return base64.b64encode(cv2.imencode(".jpg", np.full((side, side, 3), 128, np.uint8))[1].tobytes()).decode()


def test_a_look_says_what_it_sees_and_takes_only_a_frame() -> None:
    engine: Any = Fake()
    engine.people = SimpleNamespace(look=lambda image: "FACE_TOO_FAR")
    engine.documents = SimpleNamespace(look=lambda image, side: f"{side}:{image.shape[0]}")
    headers = {"authorization": f"Bearer {TOKEN}"}
    with client(engine) as http:
        assert http.post("/v1/look", json={"image": frame(), "subject": "face"}, headers=headers).json()["sight"] == "FACE_TOO_FAR"
        assert http.post("/v1/look", json={"image": frame(), "subject": "back"}, headers=headers).json()["sight"] == "back:64"
        assert http.post("/v1/look", json={"image": frame(), "subject": "hand"}, headers=headers).status_code == 400
        # A photo is not a frame: it would take the time that the next look needs.
        assert http.post("/v1/look", json={"image": frame(1300), "subject": "face"}, headers=headers).status_code == 400


def test_a_look_that_finds_the_engine_busy_is_not_made() -> None:
    engine: Any = Fake()
    looking, go_on = threading.Event(), threading.Event()

    def slow(_: Any) -> str:
        looking.set()
        go_on.wait(5)
        return "GOOD"

    engine.people = SimpleNamespace(look=slow)
    headers = {"authorization": f"Bearer {TOKEN}"}
    with client(engine) as http:
        answers: list[Any] = []
        first = threading.Thread(target=lambda: answers.append(http.post("/v1/look", json={"image": frame(), "subject": "face"}, headers=headers).json()))
        first.start()
        assert looking.wait(5)
        # Nothing waits in a queue: by the time its turn came, the picture would be another one.
        assert http.post("/v1/look", json={"image": frame(), "subject": "face"}, headers=headers).json() == {"sight": None}
        go_on.set()
        first.join(5)
        assert answers[0]["sight"] == "GOOD"
