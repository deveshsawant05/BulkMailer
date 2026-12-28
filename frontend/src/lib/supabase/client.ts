import { createBrowserClient } from "@supabase/ssr";
import { getPublicSupabaseConfig } from "@/lib/config/public";

export function createClient() {
  const { url, key } = getPublicSupabaseConfig();
  return createBrowserClient(url, key, {
    cookieOptions: {
      secure: typeof window !== "undefined" && window.location.protocol === "https:",
    },
  });
}
