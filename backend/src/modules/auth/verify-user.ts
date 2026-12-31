import { createClient, isAuthSessionMissingError } from "@supabase/supabase-js";
import { z } from "zod";
import type { Config } from "../../config/env.ts";

type VerificationResult =
  { status: "verified"; userId: string } | { status: "invalid" | "forbidden" | "unavailable" };

export type VerifyUser = (accessToken: string) => Promise<VerificationResult>;

const providerUser = z.object({
  id: z.uuid(),
  role: z.string(),
  is_anonymous: z.boolean(),
  email: z.string().nullish(),
  email_confirmed_at: z.iso.datetime({ offset: true }).nullish(),
});

const REJECTED_CREDENTIAL_CODES = new Set([
  "bad_jwt",
  "no_authorization",
  "session_expired",
  "user_not_found",
]);

export function createUserVerifier(config: Config): VerifyUser {
  const supabase = createClient(config.supabaseUrl, config.supabasePublishableKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: {
      fetch(input, options) {
        return fetch(input, { ...options, redirect: "error", signal: AbortSignal.timeout(2_000) });
      },
    },
  });

  return async (accessToken) => {
    try {
      // Providing the token explicitly keeps verification independent of session state.
      const { data, error } = await supabase.auth.getUser(accessToken);
      if (error) {
        const rejected =
          error.status === 401 ||
          error.status === 403 ||
          // The Auth user endpoint uses validation_failed for a mismatched token audience.
          (error.status === 400 && error.code === "validation_failed") ||
          isAuthSessionMissingError(error) ||
          (error.code !== undefined && REJECTED_CREDENTIAL_CODES.has(error.code));
        return { status: rejected ? "invalid" : "unavailable" };
      }

      const user = providerUser.safeParse(data.user);
      if (!user.success) return { status: "unavailable" };
      if (user.data.is_anonymous || user.data.role !== "authenticated")
        return { status: "invalid" };
      if (!user.data.email || !user.data.email_confirmed_at) return { status: "forbidden" };
      if (config.restrictedOwnerId && user.data.id !== config.restrictedOwnerId)
        return { status: "forbidden" };
      return { status: "verified", userId: user.data.id };
    } catch {
      return { status: "unavailable" };
    }
  };
}
