import { cookies } from "next/headers";
import { getAuthOrigin, getRecoverySigningKey } from "@/lib/auth/config";
import { emailLinkToken } from "@/lib/auth/input";
import {
  PENDING_RECOVERY_COOKIE,
  authLinkCookieOptions,
  validateRecoveryState,
} from "@/lib/auth/recovery";
import { authRedirect } from "@/lib/auth/responses";

export async function GET(request: Request) {
  const origin = getAuthOrigin();
  const key = getRecoverySigningKey();
  const params = new URL(request.url).searchParams;
  const token = emailLinkToken(params.get("token_hash"));
  const state = params.get("state");
  if (
    !origin ||
    !key ||
    params.size !== 2 ||
    !token ||
    !state ||
    !validateRecoveryState(key, state)
  ) {
    return authRedirect("/auth/error?issue=recovery", origin);
  }

  // A GET only stages the link. Supabase consumes it after explicit confirmation by POST.
  (await cookies()).set(
    PENDING_RECOVERY_COOKIE,
    `${token}:${state}`,
    authLinkCookieOptions(origin),
  );
  return authRedirect("/auth/recovery", origin);
}
