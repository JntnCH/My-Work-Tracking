import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const CONSENT_VERSION = "face-verification-consent-v1";
const CHALLENGE_TTL_MS = 2 * 60 * 1000;

type FacePurpose = "enrollment" | "check_in" | "check_out";

function randomToken(byteLength = 32): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (value) => value.toString(16).padStart(2, "0")).join("");
}

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (value) => value.toString(16).padStart(2, "0")).join("");
}

function createChallengeSequence(): string[] {
  const actions = ["blink", "turn_left", "turn_right"];
  const random = new Uint32Array(actions.length);
  crypto.getRandomValues(random);
  for (let index = actions.length - 1; index > 0; index -= 1) {
    const swapIndex = random[index]! % (index + 1);
    [actions[index], actions[swapIndex]] = [actions[swapIndex]!, actions[index]!];
  }
  return actions;
}

async function getAdmin() {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}

/**
 * Records explicit biometric consent for the authenticated account.
 * This does not enroll a face or create a usable biometric template.
 */
export const acceptFaceVerificationConsent = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) =>
    z.object({ accepted: z.literal(true) }).strict().parse(input),
  )
  .handler(async ({ context }) => {
    const admin = await getAdmin();
    const now = new Date().toISOString();

    const { data: current, error: readError } = await admin
      .from("face_profiles")
      .select("status")
      .eq("user_id", context.userId)
      .maybeSingle();

    if (readError) throw new Error("ตรวจสอบสถานะ Face Verification ไม่สำเร็จ");
    if (current?.status === "active") {
      throw new Error("บัญชีนี้ลงทะเบียนใบหน้าแล้ว หากต้องการลงทะเบียนใหม่ต้องผ่านขั้นตอนเพิกถอนเดิมก่อน");
    }

    const { error } = await admin.from("face_profiles").upsert(
      {
        user_id: context.userId,
        status: "pending",
        consent_version: CONSENT_VERSION,
        consented_at: now,
        consent_revoked_at: null,
        updated_at: now,
      },
      { onConflict: "user_id" },
    );

    if (error) throw new Error("บันทึกความยินยอมไม่สำเร็จ");
    return { accepted: true, consentVersion: CONSENT_VERSION, status: "pending" as const };
  });

/**
 * Issues a short-lived, single-use challenge bound to this authenticated user
 * and one exact purpose. Face matching and liveness are performed by the
 * dedicated verification service; issuing a challenge is not verification.
 */
export const issueFaceVerificationChallenge = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) =>
    z.object({
      purpose: z.enum(["enrollment", "check_in", "check_out"]),
    }).strict().parse(input),
  )
  .handler(async ({ data, context }) => {
    const purpose: FacePurpose = data.purpose;
    const admin = await getAdmin();

    const { data: profile, error: profileError } = await admin
      .from("face_profiles")
      .select("status, consent_version, consented_at, consent_revoked_at")
      .eq("user_id", context.userId)
      .maybeSingle();

    if (profileError) throw new Error("ตรวจสอบโปรไฟล์ใบหน้าไม่สำเร็จ");
    if (!profile || !profile.consent_version || !profile.consented_at || profile.consent_revoked_at) {
      throw new Error("บัญชีนี้ยังไม่มีความยินยอม Face Verification ที่ใช้งานได้");
    }

    if (purpose === "enrollment" && profile.status !== "pending") {
      throw new Error("ต้องยืนยันความยินยอมก่อนเริ่มลงทะเบียนใบหน้า");
    }
    if ((purpose === "check_in" || purpose === "check_out") && profile.status !== "active") {
      throw new Error("บัญชีนี้ยังไม่มีใบหน้าที่ลงทะเบียนและเปิดใช้งานแล้ว");
    }

    const challengeToken = randomToken();
    const challengeHash = await sha256(challengeToken);
    const sequence = createChallengeSequence();
    const expiresAt = new Date(Date.now() + CHALLENGE_TTL_MS).toISOString();

    const { data: challenge, error } = await admin
      .from("face_challenges")
      .insert({
        user_id: context.userId,
        challenge_hash: challengeHash,
        purpose,
        challenge_sequence: sequence,
        expires_at: expiresAt,
      })
      .select("id, expires_at")
      .single();

    if (error || !challenge) throw new Error("สร้าง Face Verification Challenge ไม่สำเร็จ");

    return {
      challengeId: challenge.id,
      challengeToken,
      purpose,
      sequence,
      expiresAt: challenge.expires_at,
    };
  });

/**
 * Returns only the authenticated account's enrollment state. No templates,
 * challenge hashes, embeddings, or evidence paths are exposed to the browser.
 */
export const getFaceVerificationStatus = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const admin = await getAdmin();
    const { data, error } = await admin
      .from("face_profiles")
      .select("status, consent_version, consented_at, enrolled_at, consent_revoked_at, updated_at")
      .eq("user_id", context.userId)
      .maybeSingle();

    if (error) throw new Error("โหลดสถานะ Face Verification ไม่สำเร็จ");
    return {
      status: data?.status ?? "not_enrolled",
      consentVersion: data?.consent_version ?? null,
      consentedAt: data?.consented_at ?? null,
      enrolledAt: data?.enrolled_at ?? null,
      consentRevoked: Boolean(data?.consent_revoked_at),
      updatedAt: data?.updated_at ?? null,
    };
  });
