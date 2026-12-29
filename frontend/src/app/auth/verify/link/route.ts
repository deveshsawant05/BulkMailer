import { cookies } from "next/headers";
import { getAuthOrigin } from "@/lib/auth/config";
import { emailLinkToken, PENDING_SIGNUP_COOKIE } from "@/lib/auth/input";
import { authLinkCookieOptions } from "@/lib/auth/recovery";
import { authRedirect } from "@/lib/auth/responses";

export async function GET(request: Request) {
  const origin = getAuthOrigin();
  const params = new URL(request.url).searchParams;
  const token = emailLinkToken(params.get("token_hash"));
  if (!origin || !token || params.size !== 1) {
    return authRedirect("/auth/error?issue=signup", origin);
  }

  // Only the confirmation POST consumes the token, so mail scanners can open the link safely.
  (await cookies()).set(PENDING_SIGNUP_COOKIE, token, authLinkCookieOptions(origin));
  return authRedirect("/auth/verify", origin);
}
