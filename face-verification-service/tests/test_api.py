from __future__ import annotations

from types import SimpleNamespace
from uuid import uuid4

from fastapi.testclient import TestClient

from app import main


client = TestClient(main.app)


def _valid_form(client_authorization: str = "Bearer test-token"):
    return client.post(
        "/v1/verify",
        headers={"Authorization": client_authorization},
        data={
            "challenge_id": str(uuid4()),
            "challenge_token": "one-time-secret",
            "purpose": "check_in",
            "gps": '{"lat":13.0,"lng":100.0}',
        },
        files={"capture": ("capture.jpg", b"not-decoded-in-fail-closed-test", "image/jpeg")},
    )


def test_verification_requires_bearer_token():
    response = client.post(
        "/v1/verify",
        data={
            "challenge_id": str(uuid4()),
            "challenge_token": "token",
            "purpose": "check_in",
            "gps": '{"lat":13,"lng":100}',
        },
        files={"capture": ("capture.jpg", b"x", "image/jpeg")},
    )
    assert response.status_code == 401


def test_invalid_purpose_is_rejected_before_authentication():
    response = client.post(
        "/v1/verify",
        headers={"Authorization": "Bearer token"},
        data={
            "challenge_id": str(uuid4()),
            "challenge_token": "token",
            "purpose": "check_out_bypass",
            "gps": '{"lat":13,"lng":100}',
        },
        files={"capture": ("capture.jpg", b"x", "image/jpeg")},
    )
    assert response.status_code == 400


def test_challenge_is_bound_to_authenticated_user_and_purpose(monkeypatch):
    captured = {}

    async def fake_request_user(token: str):
        assert token == "test-token"
        return {"id": "authenticated-user-123"}

    async def fake_rest_request(method, table, *, params=None, payload=None, prefer=None):
        captured.setdefault(table, []).append({"method": method, "params": params, "payload": payload})
        if table == "face_challenges":
            return SimpleNamespace(json=lambda: [{"id": str(uuid4()), "challenge_sequence": ["blink"]}])
        return SimpleNamespace(json=lambda: [{
            "status": "active",
            "consent_version": "v1",
            "consented_at": "2026-12-03T00:00:00Z",
            "consent_revoked_at": None,
        }])

    class NoPadEngine:
        def __init__(self):
            raise main.ModelConfigurationError("model not configured")

    monkeypatch.setattr(main, "request_user", fake_request_user)
    monkeypatch.setattr(main, "rest_request", fake_rest_request)
    monkeypatch.setattr(main, "FaceEngine", NoPadEngine)

    response = _valid_form()

    assert response.status_code == 503
    challenge_update = captured["face_challenges"][0]
    assert challenge_update["method"] == "PATCH"
    assert challenge_update["params"]["user_id"] == "eq.authenticated-user-123"
    assert challenge_update["params"]["purpose"] == "eq.check_in"
    assert challenge_update["params"]["consumed_at"] == "is.null"


def test_replayed_or_unknown_challenge_is_rejected(monkeypatch):
    async def fake_request_user(token: str):
        return {"id": "authenticated-user-123"}

    async def fake_rest_request(method, table, *, params=None, payload=None, prefer=None):
        assert params["user_id"] == "eq.authenticated-user-123"
        return SimpleNamespace(json=lambda: [])

    monkeypatch.setattr(main, "request_user", fake_request_user)
    monkeypatch.setattr(main, "rest_request", fake_rest_request)

    response = _valid_form()

    assert response.status_code == 409
    assert response.json()["detail"] == "Challenge expired, invalid, or already used"
