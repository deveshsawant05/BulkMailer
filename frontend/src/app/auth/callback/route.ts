import { getAuthOrigin } from "@/lib/auth/config";
import { hasVerifiedEmail } from "@/lib/auth/provider-user";
import { authRedirect } from "@/lib/auth/responses";
import { parseOAuthCallback } from "@/lib/auth/routes";
import { createClient } from "@/lib/supabase/server";

export async function GET(request: Request) {
  const origin = getAuthOrigin();
  const callback = parseOAuthCallback(new URL(request.url).searchParams);
  const failure = () => authRedirect("/auth/error?issue=google", origin);
  if (!origin || !callback) return failure();

  try {
    const supabase = await createClient();
    const { data, error } = await supabase.auth.exchangeCodeForSession(
      callback.code,
      callback.flowId ? { flowId: callback.flowId } : undefined,
    );
    if (error || !data.session) return failure();
    if (
      ("redirectType" in data && data.redirectType === "recovery") ||
      !hasVerifiedEmail(data.user)
    ) {
      await supabase.auth.signOut({ scope: "local" });
      return failure();
    }
    return authRedirect(callback.next, origin);
  } catch {
    return failure();
  }
}
