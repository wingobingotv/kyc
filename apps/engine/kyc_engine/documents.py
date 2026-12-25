"""Reads a photographed document. Reading is not authenticity: a good forgery reads as well as the real thing."""

import re
import unicodedata
from dataclasses import dataclass, field
from datetime import date
from pathlib import Path
from threading import Lock
from typing import Any

import cv2
import numpy as np
from rapidocr import LangRec, ModelType, OCRVersion, RapidOCR

from .faces import Faces, Image, light
from .mrz import Mrz, parse

# Lines below this are neither used nor reported: a wrong value in the form is worse than an empty one.
MIN_CONFIDENCE = 0.75
# Enough for a number that also has a correct check digit.
MIN_CONFIDENCE_CHECKED = 0.6
# Starting values, not calibrated. Each only asks for a better photo, and after a few tries a person looks.
MAX_TILT = 20.0
GLARE_SHARE = (0.015, 0.5)
# For a look at the live picture. Text that covers less of it than this belongs to a document that is held too far away.
FAR = 0.1
EDITORS = re.compile(r"photoshop|gimp|lightroom|snapseed|picsart|canva|affinity|pixelmator|facetune", re.I)

DIGITS = str.maketrans("۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩", "01234567890123456789")
LETTERS = str.maketrans("يىكةۀ", "ییکهه")
# The labels on an Iranian national card, longest first so that a surname is not read as a name.
LABELS = (
    ("surname", re.compile(r"نام\s*خانوادگی")),
    (None, re.compile(r"نام\s*پدر")),
    ("document_number", re.compile(r"شماره\s*ملی")),
    ("date_of_birth", re.compile(r"تاریخ\s*تولد")),
    ("expiry_date", re.compile(r"پایان\s*اعتبار")),
    ("given_name", re.compile(r"(?<!\S)نام(?!\S)")),
)


@dataclass(frozen=True)
class Line:
    text: str
    confidence: float
    box: Any

    @property
    def middle(self) -> float:
        return float(self.box[:, 1].mean())

    @property
    def height(self) -> float:
        return float(np.linalg.norm(self.box[3] - self.box[0]))


@dataclass(frozen=True)
class ReadField:
    name: str
    value: str
    # As printed: Persian for what comes from an Iranian card, Gregorian for the machine-readable lines.
    calendar: str | None
    source: str
    confidence: float


@dataclass
class Reading:
    problem: str | None
    codes: list[str] = field(default_factory=list)
    fields: list[ReadField] = field(default_factory=list)
    lines: int = 0
    mrz: str | None = None


def persian(text: str) -> str:
    return re.sub(r"[\s:]+", " ", unicodedata.normalize("NFKC", text).translate(LETTERS).translate(DIGITS)).strip(" .-")


def national_number(value: str) -> bool:
    """The check digit of an Iranian national number."""
    if not re.fullmatch(r"\d{10}", value) or len(set(value)) == 1:
        return False
    rest = sum(int(c) * (10 - i) for i, c in enumerate(value[:9])) % 11
    return int(value[9]) == (rest if rest < 2 else 11 - rest)


def tilt(lines: list[Line]) -> float:
    """Degrees by which the text runs away from level."""
    wide = [line.box for line in lines if np.ptp(line.box[:, 0]) > 2 * np.ptp(line.box[:, 1])] or [line.box for line in lines]
    return float(np.median([np.degrees(np.arctan2(*(b[1] - b[0])[::-1])) for b in wide])) if wide else 0.0


class Documents:
    def __init__(self, models: Path, faces: Faces) -> None:
        self._faces = faces

        def reader(language: LangRec, file: str) -> RapidOCR:
            return RapidOCR(params={
                "Global.log_level": "error", "Global.text_score": 0.0, "EngineConfig.onnxruntime.intra_op_num_threads": 2,
                "Det.ocr_version": OCRVersion.PPOCRV5, "Det.model_type": ModelType.MOBILE, "Det.model_path": str(models / "text_find.onnx"),
                "Rec.ocr_version": OCRVersion.PPOCRV5, "Rec.model_type": ModelType.MOBILE, "Rec.lang_type": language, "Rec.model_path": str(models / file),
            })

        self._latin = reader(LangRec.LATIN, "text_latin.onnx")
        self._arabic = reader(LangRec.ARABIC, "text_arabic.onnx")
        self._lock = Lock()
        # Only finds where text is and never reads it. Its own, so that a look does not wait for a reading, or change how one is made.
        self._finder = RapidOCR(params={
            "Global.log_level": "error", "Global.use_cls": False, "Global.use_rec": False, "EngineConfig.onnxruntime.intra_op_num_threads": 1,
            "Det.ocr_version": OCRVersion.PPOCRV5, "Det.model_type": ModelType.MOBILE, "Det.model_path": str(models / "text_find.onnx"),
        })
        self._finding = Lock()

    def lines(self, image: Image, arabic: bool) -> list[Line]:
        with self._lock:
            # The return type depends on options of the library that are not used here.
            result: Any = (self._arabic if arabic else self._latin)(image)
        if result.boxes is None or result.txts is None or result.scores is None:
            return []
        return [Line(t, float(s), np.asarray(b)) for t, s, b in zip(result.txts, result.scores, result.boxes, strict=True)]

    def found(self, image: Image) -> list[Line]:
        """Where text is, without what it says."""
        with self._finding:
            result: Any = self._finder(image)
        return [] if result.boxes is None else [Line("", 1.0, np.asarray(box)) for box in result.boxes]

    def look(self, image: Image, side: str) -> str:
        """For a frame of the live picture, many times a minute: whether a document is in it and how it lies. Nothing is read,
        and this judges no photo: the one that is taken is read in full."""
        if wrong := light(image):
            return wrong
        portrait = False
        if side == "front":
            # However the phone is held. A face is only found the right way up.
            for turns in range(4):
                turned = np.ascontiguousarray(np.rot90(image, turns))
                if self._faces.detect(turned):
                    image, portrait = turned, True
                    break
        lines = self.found(image)
        if not portrait and sum(np.ptp(line.box[:, 1]) > 1.5 * np.ptp(line.box[:, 0]) for line in lines) > len(lines) / 2:
            # Lines of text are wide. Where they are tall, the document lies on its side.
            image = np.ascontiguousarray(np.rot90(image))
            lines = self.found(image)
        problem = self._problem(image, lines, portrait, side)
        if problem:
            return problem
        _, _, width, height = cv2.boundingRect(np.concatenate([line.box for line in lines]).astype(np.float32))
        return "TOO_FAR" if width * height < FAR * image.shape[0] * image.shape[1] else "GOOD"

    def upright(self, image: Image, side: str) -> tuple[Image, bool]:
        """The picture the right way up, and whether it shows a portrait."""
        for turns in range(4):
            turned = np.ascontiguousarray(np.rot90(image, turns))
            if self._faces.largest(turned):
                return turned, True
            if side == "back" and turns == 0:
                # Most backs have no portrait. Lines of text are wide; if they are tall, the picture lies on its side.
                boxes = [line.box for line in self.lines(image, False)]
                tall = sum(np.ptp(b[:, 1]) > 1.5 * np.ptp(b[:, 0]) for b in boxes)
                return (np.ascontiguousarray(np.rot90(image)) if boxes and tall > len(boxes) / 2 else image), False
        return image, False

    def read(self, image: Image, country: str, kind: str, side: str, today: date, software: str | None = None) -> Reading:
        scale = min(1.0, 2000 / max(image.shape[:2]))
        if scale < 1:
            image = cv2.resize(image, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA).astype(np.uint8, copy=False)
        image, portrait = self.upright(image, side)
        latin = self.lines(image, False)
        angle = tilt(latin)
        if 1.5 < abs(angle) <= MAX_TILT:
            # Level text reads better, and a label then stands beside its value.
            h, w = image.shape[:2]
            image = cv2.warpAffine(image, cv2.getRotationMatrix2D((w / 2, h / 2), angle, 1.0), (w, h), borderMode=cv2.BORDER_REPLICATE).astype(np.uint8, copy=False)
            latin = self.lines(image, False)
        good = [line for line in latin if line.confidence >= MIN_CONFIDENCE and len(line.text.strip()) >= 2]
        script = self.lines(image, True) if country in ARABIC_SCRIPT else []
        good_script = [line for line in script if line.confidence >= MIN_CONFIDENCE and len(line.text.strip()) >= 2]
        seen = max(good, good_script, key=len)

        reading = Reading(problem=self._problem(image, seen, portrait, side), lines=len(seen))
        if software and EDITORS.search(software):
            reading.codes.append("EDITED_WITH_SOFTWARE")
        mrz = parse([line.text for line in sorted(latin, key=lambda x: x.middle)], today)
        if mrz:
            reading.mrz = mrz.kind
            self._from_mrz(reading, mrz, latin, [line.text for line in good])
        elif kind == "PASSPORT":
            reading.codes.append("MRZ_NOT_READ")
        if country == "IR":
            self._from_card(reading, [line for line in script if line.confidence >= MIN_CONFIDENCE_CHECKED])
        return reading

    def _problem(self, image: Image, lines: list[Line], portrait: bool, side: str) -> str | None:
        h, w = image.shape[:2]
        if len(lines) < 3:
            return "NO_DOCUMENT"
        points = np.concatenate([line.box for line in lines]).astype(np.float32)
        if points.min() < 3 or points[:, 0].max() > w - 4 or points[:, 1].max() > h - 4:
            return "CROPPED"
        if abs(tilt(lines)) > MAX_TILT:
            return "TILTED"
        if side == "front" and not portrait:
            return "NO_PORTRAIT"
        x, y, bw, bh = cv2.boundingRect(points)
        area = image[y : y + bh, x : x + bw]
        blown = cv2.morphologyEx((area.min(axis=2) >= 252).astype(np.uint8), cv2.MORPH_OPEN, np.ones((9, 9), np.uint8))
        _, _, stats, _ = cv2.connectedComponentsWithStats(blown)
        share = float(stats[1:, cv2.CC_STAT_AREA].max()) / blown.size if len(stats) > 1 else 0.0
        return "GLARE" if GLARE_SHARE[0] < share < GLARE_SHARE[1] else None

    @staticmethod
    def _from_mrz(reading: Reading, mrz: Mrz, latin: list[Line], printed: list[str]) -> None:
        confidence = min((line.confidence for line in latin if "<" in line.text), default=0.0)
        values = {"full_name": mrz.full_name, "date_of_birth": mrz.date_of_birth, "document_number": mrz.document_number, "expiry_date": mrz.expiry_date, "issuing_country": mrz.issuer}
        for name, value in values.items():
            # A value that fails its own check digit is a sign for the reviewer, never a suggestion to the user.
            if value and name not in mrz.failed:
                reading.fields.append(ReadField(name, value, "gregorian" if name in ("date_of_birth", "expiry_date") else None, "MRZ", confidence))
        if mrz.failed:
            reading.codes.append("MRZ_CHECK_DIGIT_INVALID")
        elif len(mrz.document_number) >= 6:
            flat = ["".join(c for c in text.upper() if c.isalnum()) for text in printed if "<" not in text]
            # Only when something of that shape is printed: many cards have the number on the other side.
            shaped = [t for t in flat if len(t) == len(mrz.document_number) and sum(c.isdigit() for c in t) >= 5]
            if shaped and not any(mrz.document_number in t for t in flat):
                reading.codes.append("MRZ_DIFFERS_FROM_PRINT")

    @staticmethod
    def _from_card(reading: Reading, lines: list[Line]) -> None:
        found: dict[str, tuple[str, float]] = {}
        for text, confidence in rows(lines):
            for name, label in LABELS:
                if not (m := label.search(text)):
                    continue
                value = (text[: m.start()] + " " + text[m.end() :]).strip(" .-")
                if name in ("date_of_birth", "expiry_date"):
                    d = re.search(r"(1[34]\d\d)\s*[/.-]\s*(\d{1,2})\s*[/.-]\s*(\d{1,2})", value)
                    value = f"{d[1]}/{int(d[2]):02}/{int(d[3]):02}" if d else ""
                elif name == "document_number":
                    digits = re.sub(r"[\s-]", "", value)
                    value = digits if national_number(digits) else ""
                elif name and not re.fullmatch(r"[\u0600-\u06FF\u200c ]{2,60}", value):
                    value = ""
                if name and value and (confidence >= MIN_CONFIDENCE or name == "document_number"):
                    found.setdefault(name, (value, confidence))
                break
        have = {f.name for f in reading.fields}
        if "given_name" in found and "surname" in found:
            given, surname = found["given_name"], found["surname"]
            found["full_name"] = (f"{given[0]} {surname[0]}", min(given[1], surname[1]))
            # The name is written in the user's own script here, so it goes before the one in Latin letters.
            reading.fields = [f for f in reading.fields if f.name != "full_name"]
            have.discard("full_name")
        for name in ("full_name", "date_of_birth", "document_number", "expiry_date"):
            if name in found and name not in have:
                reading.fields.append(ReadField(name, found[name][0], "persian" if "date" in name else None, "OCR", found[name][1]))


def rows(lines: list[Line]) -> list[tuple[str, float]]:
    """A label and its value are often found apart. What stands at one height is one row, read from right to left."""
    out: list[list[Line]] = []
    for line in sorted(lines, key=lambda x: x.middle):
        if out and abs(line.middle - np.mean([x.middle for x in out[-1]])) < 0.6 * line.height:
            out[-1].append(line)
        else:
            out.append([line])
    return [(persian(" ".join(x.text for x in sorted(row, key=lambda x: -float(x.box[:, 0].max())))), min(x.confidence for x in row)) for row in out]


# Countries whose documents carry Arabic letters. For the others the second reading would only cost time.
ARABIC_SCRIPT = frozenset("IR AF IQ PK SA AE KW QA BH OM YE JO LB SY EG LY TN DZ MA SD PS MR".split())
