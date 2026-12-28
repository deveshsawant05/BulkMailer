import "server-only";

import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { getAuthOrigin } from "@/lib/auth/config";
import { getPublicSupabaseConfig } from "@/lib/config/public";

export async function createClient() {
  const cookieStore = await cookies();

  const { url, key } = getPublicSupabaseConfig();
  return createServerClient(url, key, {
    cookieOptions: {
      secure: getAuthOrigin()?.startsWith("https:") ?? process.env.NODE_ENV === "production",
    },
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          cookiesToSet.forEach(({ name, value, options }) => cookieStore.set(name, value, options));
        } catch {
          // The `setAll` method was called from a Server Component.
          // This can be ignored if you have the proxy refreshing
          // user sessions.
        }
      },
    },
  });
}
