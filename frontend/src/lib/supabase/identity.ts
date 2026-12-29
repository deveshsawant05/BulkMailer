import "server-only";

import { isAuthSessionMissingError, type SupabaseClient } from "@supabase/supabase-js";
import { hasVerifiedEmail } from "@/lib/auth/provider-user";

export async function getIdentity(supabase: SupabaseClient) {
  try {
    const { data, error } = await supabase.auth.getUser();
    if (error) {
      const rejected =
        isAuthSessionMissingError(error) ||
        error.status === 401 ||
        error.status === 403 ||
        error.code === "bad_jwt";
      return { status: rejected ? "unauthenticated" : "unavailable" } as const;
    }
    if (!data.user) return { status: "unauthenticated" } as const;
    if (!hasVerifiedEmail(data.user)) return { status: "forbidden" } as const;
    return { status: "verified", userId: data.user.id } as const;
  } catch {
    return { status: "unavailable" } as const;
  }
}
