import base64
import os

import pytest

from app.security import decrypt_template, encrypt_template, sha256_hex


def test_sha256_hex_is_deterministic():
    assert sha256_hex("challenge") == sha256_hex("challenge")
    assert sha256_hex("challenge") != sha256_hex("another")


def test_template_encryption_round_trip_is_user_bound(monkeypatch):
    monkeypatch.setenv("FACE_TEMPLATE_ENCRYPTION_KEY", base64.b64encode(os.urandom(32)).decode())
    original = b"sample-face-template"
    sealed = encrypt_template(original, "user-a")

    ciphertext = bytes.fromhex(sealed["ciphertext"][2:])
    nonce = bytes.fromhex(sealed["iv"][2:])
    tag = bytes.fromhex(sealed["auth_tag"][2:])

    assert decrypt_template(ciphertext, nonce, tag, "user-a") == original
    with pytest.raises(Exception):
        decrypt_template(ciphertext, nonce, tag, "user-b")


def test_encryption_rejects_wrong_key_size(monkeypatch):
    monkeypatch.setenv("FACE_TEMPLATE_ENCRYPTION_KEY", base64.b64encode(b"short").decode())
    with pytest.raises(RuntimeError):
        encrypt_template(b"template", "user-a")
