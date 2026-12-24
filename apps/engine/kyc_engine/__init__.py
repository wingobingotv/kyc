"""Faces, documents and speech for the KYC service, on our own machine. It keeps nothing and knows no case, name or platform."""

import os

# Both are read when the libraries are first imported. The API has the same limit for pictures.
os.environ.setdefault("OPENCV_IO_MAX_IMAGE_PIXELS", "50000000")
# onnxruntime reports its use to Microsoft unless told not to.
os.environ.setdefault("ORT_DISABLE_TELEMETRY", "1")

VERSION = "1.0.0"
