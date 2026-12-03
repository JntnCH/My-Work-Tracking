from __future__ import annotations

import json
import os
from datetime import datetime, timezone
from typing import Any
from uuid import UUID

import httpx
from fastapi import FastAPI, File, Form, Header, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware

from .face_engine import FaceEngine, ModelConfigurationError, PresentationAttackDetectionUnavailable
from .security import sha256_hex

SUPABASE_URL = os.environ.get("SUPABASE_URL", "").rstrip("/")
SUPABASE_SERVICE_ROLE_KEY = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "")
MAX_CAPTURE_BYTES = int(os.environ.get("MAX_CAPTURE_BYTES", "8388608"))
ALLOWED_PURPOSES = {"enrollment", "check_in", "check_out"}

app = FastAPI(title="Work Tracking Face Verification API", version="0.1.0")
origins = [item.strip() for item in os.environ.get("FACE_API_ALLOWED_ORIGINS", "").split(",") if item.strip()]
app.add_middleware(
    CORSMiddleware,
    allow_origins=origins,
    allow_credentials=False,
    allow_methods=["GET", "POST"],
    allow_headers=["Authorization", "Content-Type"],
)


def admin_headers() -> dict[str, str]:
    if not SUPABASE_URL or not SUPABASE_SERVICE_ROLE_KEY:
        raise HTTPException(status_code=503, detail="Face verification service is not configured")
    return {
        "apikey": SUPABASE_SERVICE_ROLE_KEY,
        "Authorization": f"Bearer {SUPABASE_SERVICE_ROLE_KEY}",
        "Content-Type": "application/json",
    }


async def request_user(token: str) -> dict[str, Any]:
    headers = admin_headers()
    if not token or len(token) > 8192:
        raise HTTPException(status_code=401, detail="Unauthorized")
    async with httpx.AsyncClient(timeout=10) as client:
        response = await client.get(
            f"{SUPABASE_URL}/auth/v1/user",
            headers={"apikey": headers["apikey"], "Authorization": f"Bearer {token}"},
        )
    if response.status_code != 200:
        raise HTTPException(status_code=401, detail="Invalid or expired session")
    user = response.json()
    if not user.get("id"):
        raise HTTPException(status_code=401, detail="Invalid authenticated identity")
    return user


async def rest_request(
    method: str,
    table: str,
    *,
    params: dict[str, str] | None = None,
    payload: Any = None,
    prefer: str | None = None,
) -> httpx.Response:
    headers = admin_headers()
    if prefer:
        headers["Prefer"] = prefer
    async with httpx.AsyncClient(timeout=15) as client:
        response = await client.request(
            method,
            f"{SUPABASE_URL}/rest/v1/{table}",
            headers=headers,
            params=params,
            json=payload,
        )
    if response.status_code >= 400:
        raise HTTPException(status_code=503, detail="Secure biometric data operation failed")
    return response


@app.get("/healthz")
async def healthz() -> dict[str, str]:
    return {"status": "ok", "service": "face-verification"}


@app.get("/readyz")
async def readyz() -> dict[str, Any]:
    return {
        "ready": False,
        "database_configured": bool(SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY),
        "recognition_model_configured": False,
        "pad_approved": False,
        "message": "Biometric approval is disabled pending model and PAD validation",
    }


@app.post("/v1/verify")
async def verify_capture(
    challenge_id: str = Form(...),
    challenge_token: str = Form(...),
    purpose: str = Form(...),
    gps: str = Form(...),
    capture: UploadFile = File(...),
    authorization: str | None = Header(default=None),
) -> dict[str, Any]:
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Bearer token required")
    if purpose not in ALLOWED_PURPOSES:
        raise HTTPException(status_code=400, detail="Invalid verification purpose")

    try:
        challenge_uuid = str(UUID(challenge_id))
        gps_value = json.loads(gps)
        if not isinstance(gps_value, dict):
            raise ValueError("GPS must be an object")
        lat, lng = float(gps_value["lat"]), float(gps_value["lng"])
        if not (-90 <= lat <= 90 and -180 <= lng <= 180):
            raise ValueError("GPS coordinates out of range")
    except (ValueError, KeyError, TypeError, json.JSONDecodeError):
        raise HTTPException(status_code=400, detail="Invalid challenge or GPS payload")

    if capture.content_type not in {"image/jpeg", "image/png", "video/webm", "video/mp4"}:
        raise HTTPException(status_code=415, detail="Unsupported capture format")
    raw = await capture.read(MAX_CAPTURE_BYTES + 1)
    if not raw or len(raw) > MAX_CAPTURE_BYTES:
        raise HTTPException(status_code=413, detail="Capture is empty or exceeds size limit")

    user = await request_user(authorization.removeprefix("Bearer ").strip())
    user_id = str(user["id"])
    now = datetime.now(timezone.utc).isoformat()

    # Atomic compare-and-set: only one request can consume an unexpired challenge.
    consumed = await rest_request(
        "PATCH",
        "face_challenges",
        params={
            "id": f"eq.{challenge_uuid}",
            "user_id": f"eq.{user_id}",
            "purpose": f"eq.{purpose}",
            "challenge_hash": f"eq.{sha256_hex(challenge_token)}",
            "consumed_at": "is.null",
            "expires_at": f"gt.{now}",
            "select": "id,challenge_sequence",
        },
        payload={"consumed_at": now},
        prefer="return=representation",
    )
    rows = consumed.json()
    if not isinstance(rows, list) or len(rows) != 1:
        raise HTTPException(status_code=409, detail="Challenge expired, invalid, or already used")

    profile_response = await rest_request(
        "GET",
        "face_profiles",
        params={
            "user_id": f"eq.{user_id}",
            "select": "status,consent_version,consented_at,consent_revoked_at",
        },
    )
    profiles = profile_response.json()
    if not profiles or not profiles[0].get("consent_version") or profiles[0].get("consent_revoked_at"):
        raise HTTPException(status_code=403, detail="Valid biometric consent is required")
    expected_status = "pending" if purpose == "enrollment" else "active"
    if profiles[0].get("status") != expected_status:
        raise HTTPException(status_code=403, detail="Face profile is not eligible for this action")

    # Never issue an approved event until both recognition and a validated PAD
    # adapter are available. Client code must treat this response as a denial.
    try:
        FaceEngine()
    except ModelConfigurationError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    raise HTTPException(
        status_code=503,
        detail="PAD adapter is not validated; enrollment, Check-in, and Check-out are denied",
    )
