import { PHASE_DEVELOPMENT_SERVER, PHASE_PRODUCTION_BUILD } from "next/constants.js";
import { validatePublicSupabaseConfig } from "./src/lib/config/public-validation.cjs";

/** @param {string} phase @returns {import('next').NextConfig} */
export default function nextConfig(phase) {
  if (phase !== PHASE_DEVELOPMENT_SERVER && phase !== PHASE_PRODUCTION_BUILD) return {};

  const { url, key } = validatePublicSupabaseConfig(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
  );

  // Explicit config values take precedence when Next.js reloads .env files in development.
  return {
    logging: {
      incomingRequests: {
        ignore: [
          /^\/auth\/(callback|(?:recovery|verify)\/link)(?:\?|$)/,
          /^\/api\/auth\/gmail\/callback(?:\?|$)/,
        ],
      },
    },
    env: {
      NEXT_PUBLIC_SUPABASE_URL: url,
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: key,
    },
  };
}
