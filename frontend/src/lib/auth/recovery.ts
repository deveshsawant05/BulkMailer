import "server-only";

import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { getAuthOrigin, getRecoverySigningKey } from "@/lib/auth/config";
import { emailLinkToken } from "@/lib/auth/input";
import { hasVerifiedEmail } from "@/lib/auth/provider-user";
import type { createClient } from "@/lib/supabase/server";

export const PENDING_RECOVERY_COOKIE = "bulkmailer-recovery-link";
const RECOVERY_PROOF_COOKIE = "bulkmailer-recovery-proof";
const RECOVERY_MAX_AGE = 600;
type Stage = "reset" | "finish";

function sign(key: Buffer, fields: readonly (string | number)[]) {
  return createHmac("sha256", key).update(JSON.stringify(fields)).digest("base64url");
}

function sameSignature(proof: string, expected: string) {
  return (
    proof.length === expected.length && timingSafeEqual(Buffer.from(proof), Buffer.from(expected))
  );
}

function emailTag(key: Buffer, email: string) {
  return sign(key, ["recovery-recipient", email.toLowerCase()]);
}

export function createRecoveryState(key: Buffer, email: string) {
  const expiresAt = Math.floor(Date.now() / 1000) + RECOVERY_MAX_AGE;
  const nonce = randomBytes(16).toString("base64url");
  const recipient = emailTag(key, email);
  const proof = sign(key, ["recovery-link", expiresAt, nonce, recipient]);
  return `${expiresAt}.${nonce}.${recipient}.${proof}`;
}

export function validateRecoveryState(key: Buffer, state: string | null) {
  const match = /^(\d{1,12})\.([A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{43})\.([A-Za-z0-9_-]{43})$/.exec(
    state ?? "",
  );
  const expiresAt = Number(match?.[1]);
  const [, , nonce, recipient, proof] = match ?? [];
  if (!nonce || !recipient || !proof || expiresAt <= Date.now() / 1000) return;
  if (sameSignature(proof, sign(key, ["recovery-link", expiresAt, nonce, recipient])))
    return recipient;
}

export function readPendingRecovery(key: Buffer, value: string | undefined) {
  const [hash, state, extra] = value?.split(":") ?? [];
  const token = emailLinkToken(hash ?? null);
  const recipient = validateRecoveryState(key, state ?? null);
  if (token && recipient && extra === undefined) return { token, recipient };
}

export function matchesRecoveryRecipient(key: Buffer, recipient: string, email: string) {
  return sameSignature(recipient, emailTag(key, email));
}

export function authLinkCookieOptions(origin: string) {
  return {
    httpOnly: true,
    secure: new URL(origin).protocol === "https:",
    sameSite: "lax" as const,
    path: "/auth",
    maxAge: RECOVERY_MAX_AGE,
  };
}

function signature(
  key: Buffer,
  stage: Stage,
  expiresAt: number,
  userId: string,
  accessToken: string,
) {
  return sign(key, [stage, expiresAt, userId, accessToken]);
}

export async function setRecoveryProof(
  stage: Stage,
  origin: string,
  key: Buffer,
  userId: string,
  accessToken: string,
) {
  const expiresAt = Math.floor(Date.now() / 1000) + RECOVERY_MAX_AGE;
  const value = `${stage}.${expiresAt}.${signature(key, stage, expiresAt, userId, accessToken)}`;
  (await cookies()).set(RECOVERY_PROOF_COOKIE, value, authLinkCookieOptions(origin));
}

export async function clearAuthLinkCookie(name: string, origin: string) {
  (await cookies()).set(name, "", { ...authLinkCookieOptions(origin), maxAge: 0 });
}

export async function clearRecoveryProof(origin: string) {
  await clearAuthLinkCookie(RECOVERY_PROOF_COOKIE, origin);
}

export async function getRecoveryProof(supabase: Awaited<ReturnType<typeof createClient>>) {
  const key = getRecoverySigningKey();
  const origin = getAuthOrigin();
  if (!key || !origin) return;
  const value = (await cookies()).get(RECOVERY_PROOF_COOKIE)?.value;
  const match = /^(reset|finish)\.(\d{1,12})\.([A-Za-z0-9_-]{43})$/.exec(value ?? "");
  const stage = match?.[1];
  const expiresAt = Number(match?.[2]);
  const proof = match?.[3];
  if ((stage !== "reset" && stage !== "finish") || !proof || expiresAt <= Date.now() / 1000) return;

  const session = await supabase.auth.getSession();
  const token = session.data.session?.access_token;
  if (session.error || !token) return;
  const { data, error } = await supabase.auth.getUser(token);
  if (error || !hasVerifiedEmail(data.user)) return;
  const expected = signature(key, stage, expiresAt, data.user.id, token);
  if (!sameSignature(proof, expected)) return;
  return { stage, key, origin, userId: data.user.id, token };
}
