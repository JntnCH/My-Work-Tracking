# Face Verification — Multi-user implementation

## Status

This branch now contains the database security boundary, authenticated consent/status APIs, and short-lived purpose-bound challenge issuance. It still does not perform face recognition, liveness/PAD, or enforce Check-in/Check-out, and is not enabled in production.

## Identity model

- Each enrolled profile is keyed by the authenticated Supabase Auth UUID.
- Verification is strictly 1:1: the submitted face is compared only with the template belonging to the bearer-token user.
- No cross-user face search or shared employee template is permitted.
- Guest sessions and identities without a verified Supabase JWT must not enroll or pass Check-in/Check-out.

## Planned service boundary

A private server-side verification service will:
1. Validate the caller's Supabase JWT with Supabase Auth.
2. Issue short-lived, single-use, purpose-bound challenges.
3. Detect exactly one face and reject unusable captures.
4. Create/compare embeddings only for the authenticated account.
5. Encrypt templates with an application-managed AES-256-GCM key before database storage.
6. Write original enrollment/check-in/check-out evidence to the private `face-evidence` bucket.
7. Write immutable verification events with model/version, decision, liveness result, capture time and supplied GPS.
8. Return an event ID; the work-log write must be rejected unless a successful event exists for the same user and purpose.

The service-role key and template-encryption key must exist only in the verification service's secret environment. They must never use a `VITE_` prefix or be returned to the browser.

## Model selection

Candidate stack for evaluation:
- YuNet for face detection (OpenCV Zoo model directory is MIT licensed).
- SFace for 1:1 face embeddings (OpenCV Zoo model directory states Apache-2.0).
- MediaPipe Face Landmarker for active challenge signals (Apache-2.0 SDK).

Model-directory licenses do not replace a separate review of model provenance, training-data rights, and the actual model artifact. The recognition threshold must be calibrated on representative consented captures; a published demo threshold is not a production security threshold.

## Liveness requirements

Randomized, single-use blink/head-turn challenges are an active-liveness layer, not proof against all presentation attacks. Before production enforcement, add and validate a dedicated presentation-attack-detection (PAD) model against printed photos, screen replays, recorded video, masks, low light, glasses, and varied devices. Do not claim spoof-proof behavior or biometric-grade assurance until measured results support it.

## Privacy and retention

- Obtain explicit, recorded consent before enrollment.
- Explain purpose, data categories, processing, access, retention, withdrawal, and deletion in Thai.
- Keep images and templates private; use least-privilege access and audit every decision.
- Provide a withdrawal/deletion workflow that removes the template and evidence according to the approved retention policy.
- Do not log images, embeddings, tokens, or raw GPS payloads.
- Do not activate production enforcement until the organization approves the PDPA notice, retention schedule, fallback process, and access roles.

## Required integration work

- Add the enrollment screen under Settings → Authentication.
- Replace photo-only check-in with server-verified check-in and check-out. Both actions must use the same mandatory 1:1 identity check and liveness/PAD gate; neither action may bypass it.
- Persist the returned verification event IDs in work_logs.
- Block both actions when the profile is not active, the challenge expires/replays, detection fails, liveness fails, or the similarity decision fails.
- Add account-owner history and authorized administrator audit views.
- Add service-to-service secrets for Railway and Cloudflare without exposing them to client bundles.
- Add tests for cross-account isolation, token expiry, replay, consent withdrawal, storage access, false accept/reject, and failure-safe behavior.

## Deployment rule

Do not apply the migration to the live Supabase project or enable Check-in enforcement until the API, UI, automated tests, model artifact review, and deployment secrets are all ready. Cloudflare remains unchanged during development.


## Implemented in the current feature branch

- `src/lib/face-verification.functions.ts` adds authenticated server functions to record explicit consent, return the caller's own enrollment status, and issue a two-minute challenge bound to `enrollment`, `check_in`, or `check_out`. Single-use/replay enforcement must be completed by the verification endpoint before this can be treated as secure liveness verification.
- Challenge issuance checks the caller's own profile and blocks Check-in/Check-out unless the profile is active and consent remains valid.
- The challenge sequence is randomized and contains blink, left-turn, and right-turn actions. This is only a challenge signal; it is not a PAD decision.
- `src/integrations/supabase/types.ts` now includes the new biometric tables and work-log event references.

## Not yet implemented

- Camera enrollment capture and upload to the private evidence bucket.
- The actual face detector, 1:1 embedding comparison, encrypted-template lifecycle, and dedicated PAD evaluation.
- A server endpoint that consumes and validates the challenge against captured frames and returns an approved event ID.
- Check-in and Check-out integration that requires the corresponding approved event ID before saving the work log.
- Automated tests, build/typecheck, and production deployment.


## Isolated Railway API foundation

The `face-verification-service/` directory now contains a separate FastAPI/Docker service foundation:

- Supabase Auth token validation against the Auth user endpoint.
- User-, purpose-, expiry-, and token-hash-bound challenge consumption using a single atomic PostgREST update.
- Consent/profile-state checks scoped to the authenticated user.
- AES-256-GCM template encryption helpers with user-specific associated data.
- YuNet/SFace model loading only when pinned model paths and SHA-256 values are supplied.
- Health and readiness endpoints.
- CI workflow for Python syntax checks and focused unit tests.

**Important:** The verification endpoint intentionally returns HTTP 503 after the account/challenge checks. It does not create an approved verification event, store an enrollment template, or authorize any work-log write. The PAD adapter has not been validated, and the service is not deployed. This is a fail-closed foundation, not a functioning production biometric system.

The new CI workflow is currently running. Review its result before treating the service foundation as validated.
