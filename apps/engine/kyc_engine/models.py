"""The model files: where each one comes from, its licence, and the checksum it must have.

`python -m kyc_engine.models DIR` fetches them while the image is built. The running service has no way to the internet.
"""

import hashlib
import sys
import urllib.request
from dataclasses import dataclass
from pathlib import Path


@dataclass(frozen=True)
class Model:
    file: str
    url: str
    sha256: str
    licence: str


def _hf(repository: str, commit: str, file: str) -> str:
    return f"https://huggingface.co/{repository}/resolve/{commit}/{file}"


_OCR = "https://www.modelscope.cn/models/RapidAI/RapidOCR/resolve/v3.10.0/onnx/PP-OCRv5"
_SPOOF = "https://github.com/yakhyo/face-anti-spoofing/releases/download/weights"
_NAVA = ("Nimruz/Nava-ct2", "f13b8604be2e0776b5015a4b8ccb3b6ea1dfa99c")
_WHISPER = ("dropbox-dash/faster-whisper-large-v3-turbo", "0a363e9161cbc7ed1431c9597a8ceaf0c4f78fcf")
# The two speech models differ in their weights only.
_WHISPER_FILES = {
    "config.json": "b0253ea6c0d3bea6b1e19e91a02acfd3b53f4467362efcb5a3e6b16c9b3a9b7e",
    "preprocessor_config.json": "7ccc62c6f2765af1f3b46c00c9b5894426835a05021c8b9c01eecb6dfb542711",
    "tokenizer.json": "297b13372ac43916285644fb9687add3cc62ee2a1adb60da3dc25cc94c1871fd",
    "vocabulary.json": "c69260f2ab26d659b7c398f9a2b2b48ed0df16c3b47d7326782fd9cba71690c1",
}

MODELS = [
    Model("yunet.onnx", "https://media.githubusercontent.com/media/opencv/opencv_zoo/48b10fa505aeb51fbd127fc60a5c660040e823b7/models/face_detection_yunet/face_detection_yunet_2023mar.onnx", "8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4", "MIT"),
    Model("auraface.onnx", _hf("fal/AuraFace-v1", "af6d057c9b0ec4071d4c49c80e3539258798b609", "glintr100.onnx"), "a7933ea5330113b01c9b60351d8f4c33003f145d8470ac5f0e52ee2effe25c60", "Apache-2.0"),
    Model("face_landmarker.task", "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task", "64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff", "Apache-2.0"),
    Model("spoof_near.onnx", f"{_SPOOF}/MiniFASNetV2.onnx", "b32929adc2d9c34b9486f8c4c7bc97c1b69bc0ea9befefc380e4faae4e463907", "Apache-2.0"),
    Model("spoof_wide.onnx", f"{_SPOOF}/MiniFASNetV1SE.onnx", "ebab7f90c7833fbccd46d3a555410e78d969db5438e169b6524be444862b3676", "Apache-2.0"),
    Model("text_find.onnx", f"{_OCR}/det/ch_PP-OCRv5_det_mobile.onnx", "4d97c44a20d30a81aad087d6a396b08f786c4635742afc391f6621f5c6ae78ae", "Apache-2.0"),
    Model("text_latin.onnx", f"{_OCR}/rec/latin_PP-OCRv5_rec_mobile.onnx", "b20bd37c168a570f583afbc8cd7925603890efbcdc000a59e22c269d160b5f5a", "Apache-2.0"),
    Model("text_arabic.onnx", f"{_OCR}/rec/arabic_PP-OCRv5_rec_mobile.onnx", "c1192e632d0baa9146ae5b756a0e635e3dc63c1733737ebfd1629e87144e9295", "Apache-2.0"),
    *(Model(f"nava/{f}", _hf(*_NAVA, f), sha, "MIT") for f, sha in {**_WHISPER_FILES, "model.bin": "ced47a50241dbec7eef02464aa9a3acb525d197d95f2961bc22974f9f2ba93f9"}.items()),
    *(Model(f"whisper/{f}", _hf(*_WHISPER, f), sha, "MIT") for f, sha in {**_WHISPER_FILES, "model.bin": "e76620f83d5f5b69efd3d87e3dc180c1bd21df9fbebacfd4335e5e1efcc018da"}.items()),
]


def digest(path: Path) -> str:
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def fetch(folder: Path) -> None:
    for model in MODELS:
        target = folder / model.file
        if not target.exists():
            target.parent.mkdir(parents=True, exist_ok=True)
            print(model.file, flush=True)
            urllib.request.urlretrieve(model.url, target)  # noqa: S310  The addresses are the constants above.
        if digest(target) != model.sha256:
            target.unlink()
            raise SystemExit(f"{model.file} is not the file that was tested. Nothing was kept.")


if __name__ == "__main__":
    fetch(Path(sys.argv[1]))
