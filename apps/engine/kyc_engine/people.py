"""What the engine says about people: same face, asked movement, signs of a fake, a spoken declaration.

Every limit here is a starting value. `THRESHOLDS` names the set, so that each stored result says which limits it was
judged with. Change the name whenever a number changes. How to measure them on your own data: README, "Error rates".
"""

import io
from dataclasses import dataclass, field
from itertools import pairwise
from pathlib import Path
from typing import Any, Literal

import av
import cv2
import numpy as np
import onnxruntime as ort

from .faces import Face, Faces, Image, Movement, Vector, light, sharpness
from .speech import RATE, BadMedia, Sound

THRESHOLDS = "2026-12-24"
# Public benchmark LFW, 1,100 pairs of each kind: at 0.40 no stranger is accepted and 5.5% of the right people go to a
# person; below 0.25 are 0.5% of the right people. That benchmark holds no identity documents.
SAME = 0.40
DIFFERENT = 0.25
# Below these, a comparison is more about the camera than about the person.
MIN_EYES = 32.0
MIN_SHARPNESS = 6.0
# A second face only counts when it is about as near as the first: a picture on the wall does not.
SECOND_FACE = 0.3
# For a look at the live picture, which comes in any size: the eyes at least this far apart, as a share of the shorter
# side, and their middle not further from the middle of the oval than this. Starting values for a hint, not for a check.
NEAR = 0.08
OFF_CENTRE = 0.22

Verdict = Literal["PASS", "FAIL", "INCONCLUSIVE"]
Action = Literal["TURN_LEFT", "TURN_RIGHT", "LOOK_UP", "OPEN_MOUTH", "SMILE"]
GRID = (5, 2)


@dataclass
class Outcome:
    verdict: Verdict
    score: float | None = None
    codes: list[str] = field(default_factory=list)
    # What the user can change. The API asks for another try.
    problem: str | None = None
    quality: dict[str, float] = field(default_factory=dict)


def cells(sheet: Image) -> list[Image]:
    """The pictures of one movement come as one sheet, in rows from the first to the last."""
    columns, rows = GRID
    h, w = sheet.shape[0] // rows, sheet.shape[1] // columns
    return [np.ascontiguousarray(sheet[r * h : (r + 1) * h, c * w : (c + 1) * w]) for r in range(rows) for c in range(columns)]


def turned(face: Face) -> float:
    """How far the nose is from the middle between the eyes, in eye distances. 0 is straight ahead."""
    return abs(float(face.points[2][0] - face.points[:2, 0].mean())) / max(face.eyes, 1.0)


class People:
    def __init__(self, models: Path, faces: Faces) -> None:
        self.faces = faces
        options = ort.SessionOptions()
        options.intra_op_num_threads = 1
        self._spoof = [(ort.InferenceSession(str(models / name), options, providers=["CPUExecutionProvider"]), scale) for name, scale in (("spoof_near.onnx", 2.7), ("spoof_wide.onnx", 4.0))]

    # ---- Same person?

    def portrait(self, image: Image, sheet: bool = False) -> tuple[Image, Face] | None:
        """The face to compare: the largest, or the one that looks straightest on a sheet."""
        found = [(c, f[0]) for c in (cells(image) if sheet else [image]) if (f := [x for x in [self.faces.largest(c)] if x])]
        return min(found, key=lambda x: turned(x[1]), default=None) if sheet else next(iter(found), None)

    def vector(self, image: Image, sheet: bool = False) -> Vector | None:
        found = self.portrait(image, sheet)
        return self.faces.embed(self.faces.align(*found)) if found else None

    def compare(self, first: Image, second: Image, second_is_sheet: bool = False) -> Outcome:
        a, b = self.portrait(first), self.portrait(second, second_is_sheet)
        if not a or not b:
            return Outcome("INCONCLUSIVE", codes=["FACE_NOT_FOUND"])
        crops = [self.faces.align(*a), self.faces.align(*b)]
        quality = {"eyes_first": a[1].eyes, "eyes_second": b[1].eyes, "sharpness_first": sharpness(crops[0]), "sharpness_second": sharpness(crops[1])}
        score = float(self.faces.embed(crops[0]) @ self.faces.embed(crops[1]))
        poor = min(a[1].eyes, b[1].eyes) < MIN_EYES or min(quality["sharpness_first"], quality["sharpness_second"]) < MIN_SHARPNESS
        if poor:
            # The number is still reported. It decides nothing, in either direction.
            return Outcome("INCONCLUSIVE", score, ["QUALITY_TOO_LOW"], quality=quality)
        if score >= SAME:
            return Outcome("PASS", score, quality=quality)
        return Outcome("FAIL", score, ["DIFFERENT_PERSON"], quality=quality) if score < DIFFERENT else Outcome("INCONCLUSIVE", score, ["NOT_CLEAR"], quality=quality)

    # ---- The asked movement

    def moved(self, sheet: Image, action: Action, reference: Image | None) -> Outcome:
        """Whether the person did it. A video of someone doing it, or a mask in a live picture, does it as well: this is never proof alone."""
        frames = cells(sheet)
        if min(frames[0].shape[:2]) < 120:
            return Outcome("INCONCLUSIVE", problem="TOO_SMALL")
        if any(np.abs(a.astype(np.int16) - b).mean() < 0.25 for a, b in pairwise(frames)):
            # A camera is never this quiet. The same picture was sent twice.
            return Outcome("FAIL", codes=["STILL_PICTURE"], problem="MOVEMENT_NOT_SEEN")
        found = [self.faces.detect(f) for f in frames]
        if sum(len(f) > 1 and f[1].area > SECOND_FACE * f[0].area for f in found) >= 2:
            return Outcome("INCONCLUSIVE", codes=["MORE_THAN_ONE_FACE"], problem="MORE_THAN_ONE_FACE")
        track = [m for f in frames if (m := self.faces.movement(f))]
        if len(track) < 7:
            return Outcome("INCONCLUSIVE", codes=["FACE_NOT_FOUND"], problem="FACE_NOT_VISIBLE")
        reached = amount(track, action)
        if reached < 1:
            return Outcome("FAIL", reached, ["MOVEMENT_NOT_SEEN"], problem="MOVEMENT_NOT_SEEN")
        if reference is not None:
            one, other = self.vector(reference, True), self.vector(sheet, True)
            if one is not None and other is not None and (same := float(one @ other)) < DIFFERENT:
                return Outcome("FAIL", same, ["PERSON_CHANGED"], problem="FACE_NOT_VISIBLE")
        return Outcome("PASS", reached)

    # ---- The live picture

    def look(self, image: Image) -> str:
        """For a frame of the live picture, many times a minute: whether one face is in it, near enough and straight. Nobody
        is recognised and nothing is judged: the photo that is taken is checked in full."""
        if wrong := light(image):
            return wrong
        found = self.faces.detect(image)
        if not found:
            return "FACE_NOT_VISIBLE"
        face = found[0]
        if len(found) > 1 and found[1].area > SECOND_FACE * face.area:
            return "MORE_THAN_ONE_FACE"
        h, w = image.shape[:2]
        if face.eyes < NEAR * min(h, w):
            return "FACE_TOO_FAR"
        if turned(face) > 0.25:
            return "FACE_TURNED"
        x, y = face.points[:2].mean(0)
        return "FACE_OFF_CENTRE" if abs(x / w - 0.5) > OFF_CENTRE or abs(y / h - 0.45) > OFF_CENTRE else "GOOD"

    # ---- Signs of a photo, a screen or a mask

    def genuine(self, image: Image) -> Outcome:
        """A warning at most. The open models were never tested independently, so a good number confirms nothing and the verdict is never PASS."""
        found = self.faces.detect(image)
        if not found:
            return Outcome("INCONCLUSIVE", codes=["FACE_NOT_FOUND"], problem="FACE_NOT_VISIBLE")
        face = found[0]
        if len(found) > 1 and found[1].area > SECOND_FACE * face.area:
            return Outcome("INCONCLUSIVE", codes=["MORE_THAN_ONE_FACE"], problem="MORE_THAN_ONE_FACE")
        if face.eyes < 2 * MIN_EYES:
            return Outcome("INCONCLUSIVE", problem="FACE_TOO_FAR")
        if turned(face) > 0.25:
            return Outcome("INCONCLUSIVE", problem="FACE_TURNED")
        score = float(np.mean([self._real(session, image, face, scale) for session, scale in self._spoof]))
        quality = {"eyes": face.eyes, "sharpness": sharpness(self.faces.align(image, face))}
        return Outcome("INCONCLUSIVE", score, ["PRESENTATION_ATTACK_SUSPECTED"] if score < 0.5 else [], quality=quality)

    @staticmethod
    def _real(session: ort.InferenceSession, image: Image, face: Face, scale: float) -> float:
        # Cut out as in the models' own code: raw values from 0 to 255, and the second of three classes is a real face.
        h, w = image.shape[:2]
        x, y, bw, bh = face.box
        s = min((h - 1) / bh, (w - 1) / bw, scale)
        cx, cy, half_w, half_h = x + bw / 2, y + bh / 2, bw * s / 2, bh * s / 2
        # Moved back inside when it would reach over the edge.
        left, top = min(max(cx - half_w, 0), w - 1 - 2 * half_w), min(max(cy - half_h, 0), h - 1 - 2 * half_h)
        crop = image[int(top) : int(top + 2 * half_h) + 1, int(left) : int(left + 2 * half_w) + 1]
        data = cv2.resize(crop, (80, 80)).astype(np.float32).transpose(2, 0, 1)[None]
        out: Any = session.run(None, {session.get_inputs()[0].name: data})[0]
        logits = np.asarray(out, np.float64).ravel()
        e = np.exp(logits - logits.max())
        return float(e[1] / e.sum())

    # ---- The spoken declaration

    def watch(self, video: bytes, sound: Sound, reference: Image | None, look: bool) -> tuple[Outcome, float]:
        """The picture of a declaration and its length in seconds. `look` is false when the user declined face checks: then no face is examined."""
        frames, seconds = frames_of(video)
        if not frames:
            return Outcome("INCONCLUSIVE", codes=["NO_PICTURE"], problem="NO_PICTURE"), len(sound) / RATE
        if not look:
            return Outcome("INCONCLUSIVE", codes=["FACE_CHECKS_DECLINED"]), seconds
        found = [self.faces.detect(f) for _, f in frames]
        if sum(bool(f) for f in found) < 0.7 * len(frames):
            return Outcome("INCONCLUSIVE", codes=["FACE_NOT_FOUND"], problem="FACE_NOT_VISIBLE"), seconds
        if sum(len(f) > 1 and f[1].area > SECOND_FACE * f[0].area for f in found) >= max(2, len(frames) // 10):
            return Outcome("INCONCLUSIVE", codes=["MORE_THAN_ONE_FACE"], problem="MORE_THAN_ONE_FACE"), seconds
        codes = []
        if not lips_follow(sound, [(t, m.jaw) for t, f in frames if (m := self.faces.movement(f))]):
            codes.append("LIPS_DO_NOT_MOVE")
        if reference is None:
            return Outcome("INCONCLUSIVE", codes=[*codes, "NOTHING_TO_COMPARE"]), seconds
        known = self.vector(reference)
        # From the whole length, so that nobody can change places after the first second.
        chosen = [(f, x[0]) for (_, f), x in zip(frames, found, strict=True) if x and turned(x[0]) < 0.3][:: max(1, len(frames) // 8)]
        if known is None or not chosen:
            return Outcome("INCONCLUSIVE", codes=[*codes, "FACE_NOT_FOUND"]), seconds
        scores = [float(known @ self.faces.embed(self.faces.align(f, x))) for f, x in chosen]
        score, lowest = float(np.median(scores)), min(scores)
        quality = {"eyes": float(np.median([x.eyes for _, x in chosen])), "lowest": lowest}
        if score < DIFFERENT:
            return Outcome("FAIL", score, [*codes, "DIFFERENT_PERSON"], quality=quality), seconds
        clear = score >= SAME and lowest >= DIFFERENT and quality["eyes"] >= MIN_EYES
        return Outcome("PASS" if clear and not codes else "INCONCLUSIVE", score, codes if clear else [*codes, "NOT_CLEAR"], quality=quality), seconds


def amount(track: list[Movement], action: Action) -> float:
    """How much of the asked movement was made: 1 is enough. Moving the other way as well does not count, or one shake of the head would answer everything."""
    if action in ("TURN_LEFT", "TURN_RIGHT"):
        yaw = np.array([m.yaw for m in track]) * (1 if action == "TURN_LEFT" else -1)
        return 0.0 if yaw.min() < -14 else float(min(yaw.max() / 18, (yaw.max() - yaw.min()) / 14))
    if action == "LOOK_UP":
        pitch = np.array([m.pitch for m in track])
        start = float(np.median(pitch[:2]))
        return 0.0 if pitch.min() < start - 12 else float((pitch.max() - start) / 11)
    values = np.array([m.jaw if action == "OPEN_MOUTH" else m.smile for m in track])
    return float(min(values.max() / 0.45, (values.max() - values.min()) / 0.3))


def frames_of(video: bytes, per_second: float = 4.0, limit: int = 160) -> tuple[list[tuple[float, Image]], float]:
    """Some pictures from the whole recording, each with its time."""
    out: list[tuple[float, Image]] = []
    last = 0.0
    try:
        with av.open(io.BytesIO(video), mode="r") as file:
            if not file.streams.video:
                return [], 0.0
            for frame in file.decode(video=0):
                last = float(frame.time or 0.0)
                if last >= len(out) / per_second and len(out) < limit:
                    image = frame.to_ndarray(format="bgr24")
                    # Phones store the picture as the sensor lies, with a note on how to turn it.
                    out.append((last, np.ascontiguousarray(np.rot90(image, round(frame.rotation / 90) % 4))))
    except (av.FFmpegError, ValueError) as err:
        raise BadMedia from err
    return out, last


def lips_follow(sound: Sound, jaw: list[tuple[float, float]]) -> bool:
    """Whether the mouth moves while there is a voice. A sign only: beards, poor light and quiet speakers also hide it."""
    if len(jaw) < 6 or len(sound) < RATE:
        return True
    step = RATE // 4
    loud = np.array([float(np.sqrt(np.mean(sound[i : i + step] ** 2))) for i in range(0, len(sound) - step, step)])
    speaking = loud > 0.25 * np.percentile(loud, 95)
    while_speaking = [j for t, j in jaw if (i := int(t * 4)) < len(speaking) and speaking[i]]
    return len(while_speaking) < 6 or float(np.std(while_speaking)) > 0.012
