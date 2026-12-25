"""With the model files: `ENGINE_MODELS=DIR pytest`. Pictures are drawn here. No photo of a person is in this repository.

What no drawn picture can prove, the rates for real people, comes from `kyc_engine.measure`.
"""

import os
from datetime import date
from pathlib import Path

import cv2
import numpy as np
import pytest
from PIL import Image as Pillow
from PIL import ImageDraw, ImageFont

from kyc_engine.documents import Documents
from kyc_engine.faces import Faces, Image
from kyc_engine.people import People

FOLDER = os.environ.get("ENGINE_MODELS")
pytestmark = pytest.mark.skipif(not FOLDER, reason="ENGINE_MODELS is not set")

GREY = np.full((480, 480, 3), 128, np.uint8)
NOISE = np.random.default_rng(1).integers(0, 255, (480, 480, 3), np.uint8)


@pytest.fixture(scope="module")
def people() -> People:
    models = Path(FOLDER or "")
    return People(models, Faces(models))


def test_nothing_is_never_someone(people: People) -> None:
    for one in (GREY, NOISE):
        for other in (GREY, NOISE):
            assert people.compare(one, other).verdict == "INCONCLUSIVE"
        assert people.genuine(one).verdict == "INCONCLUSIVE"


def test_what_is_no_face_is_far_from_every_other(people: People) -> None:
    # Even when a detector is fooled, the numbers must not come out alike. A model we refused gave 0.8 here.
    crops = [np.full((112, 112, 3), 128, np.uint8), NOISE[:112, :112], NOISE[200:312, 200:312, ::-1].copy()]
    vectors = [people.faces.embed(c) for c in crops]
    assert abs(float(vectors[0] @ vectors[1])) < 0.25


def test_the_same_picture_ten_times_is_not_a_movement(people: People) -> None:
    sheet = np.tile(cv2.resize(NOISE, (240, 240)), (2, 5, 1)).astype(np.uint8)
    assert people.moved(sheet, "TURN_LEFT", None).problem == "MOVEMENT_NOT_SEEN"


def passport(second: str = "L898902C36UTO7408122F3204153ZE184226B<<<<<10") -> Image:
    page = Pillow.new("RGB", (1500, 1050), "#eef2ea")
    draw = ImageDraw.Draw(page)

    def write(x: int, y: int, words: str, size: int) -> None:
        draw.text((x, y), words, fill="#111", font=ImageFont.load_default(size))

    for y, words in ((90, "UTOPIA   PASSPORT"), (190, "Surname   ERIKSSON"), (280, "Given names   ANNA MARIA"), (370, "Passport no   L898902C3"), (460, "Date of birth   12 AUG 1974"), (550, "Date of expiry   15 APR 2032")):
        write(560, y, words, 40)
    # One letter per place, as in the real font.
    for y, words in ((850, "P<UTOERIKSSON<<ANNA<MARIA<<<<<<<<<<<<<<<<<<<"), (930, second)):
        for i, letter in enumerate(words):
            write(60 + i * 31, y, letter, 40)
    return np.asarray(page)[..., ::-1].copy()


def test_a_drawn_passport_is_read_and_its_missing_portrait_is_seen() -> None:
    models = Path(FOLDER or "")
    documents = Documents(models, Faces(models))
    reading = documents.read(passport(), "UT", "PASSPORT", "front", date(2026, 12, 24))
    fields = {f.name: f.value for f in reading.fields}
    assert reading.problem == "NO_PORTRAIT" and reading.mrz == "TD3"
    assert fields["full_name"] == "ANNA MARIA ERIKSSON" and fields["document_number"] == "L898902C3" and fields["date_of_birth"] == "1974-08-12"
    assert "MRZ_CHECK_DIGIT_INVALID" not in reading.codes
    changed = documents.read(passport("L898902C36UTO8408122F3204153ZE184226B<<<<<10"), "UT", "PASSPORT", "front", date(2026, 12, 24))
    assert "MRZ_CHECK_DIGIT_INVALID" in changed.codes
    assert documents.read(GREY, "UT", "PASSPORT", "front", date(2026, 12, 24)).problem == "NO_DOCUMENT"


def test_a_live_frame_is_looked_at_and_never_read(people: People) -> None:
    documents = Documents(Path(FOLDER or ""), people.faces)
    black, white = np.zeros((360, 640, 3), np.uint8), np.full((360, 640, 3), 255, np.uint8)
    for look in (people.look, lambda frame: documents.look(frame, "front")):
        assert look(black) == "TOO_DARK" and look(white) == "TOO_BRIGHT"
    assert people.look(GREY) == "FACE_NOT_VISIBLE"
    assert documents.look(GREY, "front") == "NO_DOCUMENT"
    # As a phone sends it: small, and with the table around the document.
    table = np.full((720, 1280, 3), 90, np.uint8)
    table[130:590, 310:970] = cv2.resize(passport(), (660, 460))
    assert documents.look(table, "back") == "GOOD"
    # The drawn passport has no photo, which is what the front is asked for.
    assert documents.look(table, "front") == "NO_PORTRAIT"
    far = np.full((720, 1280, 3), 90, np.uint8)
    far[300:420, 560:730] = cv2.resize(passport(), (170, 120))
    assert documents.look(far, "back") in ("TOO_FAR", "NO_DOCUMENT")
    cut = np.ascontiguousarray(table[:, 330:])
    assert documents.look(cut, "back") == "CROPPED"
