import "server-only";

import { parseConfigUrl } from "@/lib/config/public-validation.cjs";

export function getAuthOrigin(): string | undefined {
  const value = process.env.AUTH_APP_ORIGIN;
  if (!value || !/^https?:\/\/[^/%]+\/?$/i.test(value)) return;
  const local = process.env.NODE_ENV === "development" || process.env.NODE_ENV === "test";
  return parseConfigUrl(value, local)?.origin;
}

export function isAuthRequestOrigin(origin: string | null): boolean {
  return Boolean(origin && origin === getAuthOrigin());
}

export function getCaptchaSiteKey(): string | null | undefined {
  const value = process.env.AUTH_CAPTCHA_SITE_KEY;
  if (!value) return undefined;
  return /^[A-Za-z0-9_-]{10,120}$/.test(value) ? value : null;
}

export function getRecoverySigningKey(): Buffer | undefined {
  const value = process.env.AUTH_RECOVERY_SIGNING_KEY;
  if (!value || !/^[A-Za-z0-9_-]{43}$/.test(value)) return;
  const key = Buffer.from(value, "base64url");
  if (key.length === 32 && key.toString("base64url") === value) return key;
}
