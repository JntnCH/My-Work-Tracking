from __future__ import annotations

import base64
import hashlib
import os

from cryptography.hazmat.primitives.ciphers.aead import AESGCM


def sha256_hex(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def load_encryption_key() -> bytes:
    raw = os.environ.get("FACE_TEMPLATE_ENCRYPTION_KEY", "")
    if not raw:
        raise RuntimeError("FACE_TEMPLATE_ENCRYPTION_KEY is not configured")
    try:
        key = base64.b64decode(raw, validate=True)
    except Exception as exc:
        raise RuntimeError("FACE_TEMPLATE_ENCRYPTION_KEY must be base64") from exc
    if len(key) != 32:
        raise RuntimeError("FACE_TEMPLATE_ENCRYPTION_KEY must decode to exactly 32 bytes")
    return key


def encrypt_template(template: bytes, user_id: str) -> dict[str, str]:
    nonce = os.urandom(12)
    aad = f"face-template:{user_id}:v1".encode("utf-8")
    sealed = AESGCM(load_encryption_key()).encrypt(nonce, template, aad)
    return {
        "ciphertext": "\\x" + sealed[:-16].hex(),
        "iv": "\\x" + nonce.hex(),
        "auth_tag": "\\x" + sealed[-16:].hex(),
    }


def decrypt_template(ciphertext: bytes, nonce: bytes, tag: bytes, user_id: str) -> bytes:
    aad = f"face-template:{user_id}:v1".encode("utf-8")
    return AESGCM(load_encryption_key()).decrypt(nonce, ciphertext + tag, aad)
