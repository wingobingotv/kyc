"""Finds faces, turns one into numbers, and reads its movement. Nothing is kept: every number lives for one request."""

from dataclasses import dataclass
from pathlib import Path
from threading import Lock
from typing import Any

import cv2
import mediapipe as mp
import numpy as np
import onnxruntime as ort
from mediapipe.tasks.python import BaseOptions, vision
from numpy.typing import NDArray

Image = NDArray[np.uint8]
Vector = NDArray[np.float32]

# Where ArcFace models expect the eyes, the nose and the corners of the mouth, from left to right in the picture.
TEMPLATE = np.array([[38.2946, 51.6963], [73.5318, 51.5014], [56.0252, 71.7366], [41.5493, 92.3655], [70.7299, 92.2041]], np.float64)


class BadImage(ValueError):
    """The bytes are not a picture."""


def decode(data: bytes) -> Image:
    """BGR, turned upright when the camera noted how it was held."""
    image = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR) if data else None
    if image is None:
        raise BadImage
    return image.astype(np.uint8, copy=False)


@dataclass(frozen=True)
class Face:
    box: tuple[float, float, float, float]
    score: float
    points: NDArray[np.float64]

    @property
    def eyes(self) -> float:
        """Distance between the eyes in pixels: the usual measure of how much of a face there is to see."""
        return float(np.hypot(*(self.points[1] - self.points[0])))

    @property
    def area(self) -> float:
        return self.box[2] * self.box[3]


@dataclass(frozen=True)
class Movement:
    """Degrees and 0..1. `yaw` is positive when people turn to their own left, `pitch` when they look up."""

    yaw: float
    pitch: float
    jaw: float
    smile: float


def similarity_transform(src: NDArray[np.float64], dst: NDArray[np.float64]) -> NDArray[np.float64]:
    """The turn, scale and shift that bring `src` closest to `dst` (Umeyama). It never mirrors."""
    ms, md = src.mean(0), dst.mean(0)
    s, d = src - ms, dst - md
    u, sigma, vt = np.linalg.svd(d.T @ s / len(src))
    sign = np.array([1.0, np.sign(np.linalg.det(u) * np.linalg.det(vt))])
    r = u @ np.diag(sign) @ vt
    scale = float((sigma * sign).sum() / s.var(0).sum())
    return np.hstack([scale * r, (md - scale * r @ ms)[:, None]])


class Faces:
    def __init__(self, models: Path) -> None:
        self._detector = cv2.FaceDetectorYN.create(str(models / "yunet.onnx"), "", (320, 320), 0.8, 0.3, 50)
        options = ort.SessionOptions()
        options.intra_op_num_threads = 2
        self._recognizer = ort.InferenceSession(str(models / "auraface.onnx"), options, providers=["CPUExecutionProvider"])
        self._input = self._recognizer.get_inputs()[0].name
        self._landmarker = vision.FaceLandmarker.create_from_options(
            vision.FaceLandmarkerOptions(
                base_options=BaseOptions(model_asset_buffer=(models / "face_landmarker.task").read_bytes()),
                output_face_blendshapes=True,
                output_facial_transformation_matrixes=True,
            )
        )
        # The detector and the landmarker keep state between calls.
        self._lock = Lock()

    def detect(self, image: Image, side: int = 640) -> list[Face]:
        """Largest first."""
        scale = min(1.0, side / max(image.shape[:2]))
        small = cv2.resize(image, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA) if scale < 1 else image
        with self._lock:
            self._detector.setInputSize((small.shape[1], small.shape[0]))
            _, rows = self._detector.detect(small)
        found = [] if rows is None else [
            # YuNet's "right eye" is the person's right, so it is the left one in the picture: the template's order.
            Face((r[0] / scale, r[1] / scale, r[2] / scale, r[3] / scale), float(r[14]), np.asarray(r[4:14], np.float64).reshape(5, 2) / scale)
            for r in rows
        ]
        return sorted(found, key=lambda f: -f.area)

    def largest(self, image: Image) -> Face | None:
        """The small portrait on a document can be missed at the first size."""
        return next(iter(self.detect(image) or self.detect(image, 1280)), None)

    def align(self, image: Image, face: Face) -> Image:
        return cv2.warpAffine(image, similarity_transform(face.points, TEMPLATE), (112, 112), flags=cv2.INTER_LINEAR).astype(np.uint8, copy=False)

    def embed(self, crop: Image) -> Vector:
        x = (crop[..., ::-1].astype(np.float32) - 127.5) / 127.5
        out: Any = self._recognizer.run(None, {self._input: x.transpose(2, 0, 1)[None]})[0]
        v = np.asarray(out, np.float32).ravel()
        return (v / np.linalg.norm(v)).astype(np.float32, copy=False)

    def movement(self, image: Image) -> Movement | None:
        rgb = mp.Image(image_format=mp.ImageFormat.SRGB, data=np.ascontiguousarray(image[..., ::-1]))
        with self._lock:
            result = self._landmarker.detect(rgb)
        if not result.face_landmarks:
            return None
        shapes = {c.category_name: float(c.score) for c in result.face_blendshapes[0]}
        r = np.asarray(result.facial_transformation_matrixes[0])[:3, :3]
        r = r / np.linalg.norm(r, axis=0)
        return Movement(
            yaw=float(np.degrees(np.arctan2(r[0, 2], r[2, 2]))),
            pitch=float(np.degrees(np.arcsin(np.clip(r[1, 2], -1, 1)))),
            jaw=shapes["jawOpen"],
            smile=(shapes["mouthSmileLeft"] + shapes["mouthSmileRight"]) / 2,
        )


def light(image: Image) -> str | None:
    """Of a frame of the live picture: what is wrong with its light, if anything. The limits of the page's own hint."""
    mean = float(cv2.cvtColor(image, cv2.COLOR_BGR2GRAY).mean())
    return "TOO_DARK" if mean < 50 else "TOO_BRIGHT" if mean > 225 else None


def sharpness(image: Image) -> float:
    """Of a face brought to one size, so that pictures of different size can be compared."""
    return float(cv2.Laplacian(cv2.cvtColor(image, cv2.COLOR_BGR2GRAY), cv2.CV_64F).std())
