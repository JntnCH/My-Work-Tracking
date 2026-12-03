from __future__ import annotations

import hashlib
import os
from pathlib import Path

import cv2
import numpy as np


class ModelConfigurationError(RuntimeError):
    pass


class PresentationAttackDetectionUnavailable(RuntimeError):
    pass


def _load_pinned_model(path_env: str, hash_env: str) -> str:
    path = os.environ.get(path_env, "")
    expected = os.environ.get(hash_env, "").lower()
    if not path or not expected:
        raise ModelConfigurationError(f"{path_env} and {hash_env} must be configured")
    model_path = Path(path)
    if not model_path.is_file():
        raise ModelConfigurationError(f"Model artifact not found: {path_env}")
    actual = hashlib.sha256(model_path.read_bytes()).hexdigest()
    if actual != expected:
        raise ModelConfigurationError(f"SHA-256 mismatch for {path_env}")
    return str(model_path)


class FaceEngine:
    """Server-side face detection and 1:1 embedding primitives."""

    def __init__(self) -> None:
        yunet = _load_pinned_model("YUNET_MODEL_PATH", "YUNET_MODEL_SHA256")
        sface = _load_pinned_model("SFACE_MODEL_PATH", "SFACE_MODEL_SHA256")
        self.detector = cv2.FaceDetectorYN.create(yunet, "", (320, 320), 0.8, 0.3, 5000)
        self.recognizer = cv2.FaceRecognizerSF.create(sface, "")

    def embedding(self, image_bytes: bytes) -> np.ndarray:
        image = cv2.imdecode(np.frombuffer(image_bytes, dtype=np.uint8), cv2.IMREAD_COLOR)
        if image is None or image.size == 0:
            raise ValueError("invalid_image")
        height, width = image.shape[:2]
        if width < 320 or height < 320:
            raise ValueError("image_resolution_too_low")
        self.detector.setInputSize((width, height))
        _, faces = self.detector.detect(image)
        if faces is None or len(faces) != 1:
            raise ValueError("exactly_one_face_required")
        aligned = self.recognizer.alignCrop(image, faces[0])
        vector = self.recognizer.feature(aligned).astype(np.float32).flatten()
        norm = float(np.linalg.norm(vector))
        if vector.size == 0 or not np.isfinite(vector).all() or norm <= 0:
            raise ValueError("invalid_face_embedding")
        return vector / norm

    @staticmethod
    def cosine_similarity(left: np.ndarray, right: np.ndarray) -> float:
        left = left.astype(np.float32).flatten()
        right = right.astype(np.float32).flatten()
        if left.shape != right.shape:
            raise ValueError("embedding_dimension_mismatch")
        denominator = float(np.linalg.norm(left) * np.linalg.norm(right))
        if denominator <= 0:
            raise ValueError("invalid_embedding_norm")
        return float(np.dot(left, right) / denominator)

    def check_presentation_attack(self, frames: list[bytes], expected_actions: list[str]) -> bool:
        path = os.environ.get("PAD_MODEL_PATH", "")
        expected = os.environ.get("PAD_MODEL_SHA256", "").lower()
        if not path or not expected or not Path(path).is_file():
            raise PresentationAttackDetectionUnavailable("A validated PAD model is required")
        actual = hashlib.sha256(Path(path).read_bytes()).hexdigest()
        if actual != expected:
            raise PresentationAttackDetectionUnavailable("PAD model SHA-256 mismatch")
        # Do not invent a PAD preprocessing pipeline or threshold. The adapter
        # remains disabled until its vendor/model validation report is approved.
        raise PresentationAttackDetectionUnavailable("PAD adapter has not been validated")
