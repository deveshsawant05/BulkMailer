import { validatePublicSupabaseConfig } from "./public-validation.cjs";

export function getPublicSupabaseConfig() {
  return validatePublicSupabaseConfig(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
  );
}
