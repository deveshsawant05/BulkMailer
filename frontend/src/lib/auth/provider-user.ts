import type { User } from "@supabase/supabase-js";

export function hasVerifiedEmail(user: User | null): user is User & { email: string } {
  return Boolean(
    user?.role === "authenticated" &&
    user.is_anonymous !== true &&
    user.email &&
    user.email_confirmed_at,
  );
}
