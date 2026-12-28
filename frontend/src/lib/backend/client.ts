import "server-only";

import { isAuthSessionMissingError } from "@supabase/supabase-js";
import { parseConfigUrl } from "@/lib/config/public-validation.cjs";
import { createClient } from "@/lib/supabase/server";

const REQUEST_TIMEOUT_MS = 3_000;

type IdentityResult =
  | { status: "authenticated"; userId: string }
  | { status: "unauthenticated" | "forbidden" | "unavailable" | "invalid_response" };

function getEndpoint(): URL | undefined {
  const base = process.env.BACKEND_BASE_URL;
  if (!base || !/^https?:\/\/[^/%]+\/?$/i.test(base)) return;
  const localHttp = process.env.NODE_ENV === "development" || process.env.NODE_ENV === "test";
  const url = parseConfigUrl(base, localHttp);
  if (url) return new URL("/api/v1/me", url);
}

function readIdentity(payload: unknown): string | undefined {
  if (!payload || typeof payload !== "object" || !("data" in payload)) return;
  const { data } = payload;
  if (!data || typeof data !== "object" || !("id" in data)) return;
  return typeof data.id === "string" && /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(data.id)
    ? data.id
    : undefined;
}

export async function getBackendIdentity(): Promise<IdentityResult> {
  const endpoint = getEndpoint();
  if (!endpoint) return { status: "unavailable" };

  try {
    const supabase = await createClient();
    // The session supplies the bearer token. Express verifies it before returning an identity.
    const { data, error } = await supabase.auth.getSession();
    if (error) {
      return { status: isAuthSessionMissingError(error) ? "unauthenticated" : "unavailable" };
    }
    const token = data.session?.access_token;
    if (!token) return { status: "unauthenticated" };

    const signal = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
    const response = await fetch(endpoint, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
      cache: "no-store",
      redirect: "error",
      signal,
    });
    if (!response.ok) {
      await response.body?.cancel();
      if (response.status === 403) return { status: "forbidden" };
      return { status: response.status === 401 ? "unauthenticated" : "unavailable" };
    }

    try {
      const payload: unknown = await response.json();
      const userId = readIdentity(payload);
      return userId ? { status: "authenticated", userId } : { status: "invalid_response" };
    } catch {
      return { status: signal.aborted ? "unavailable" : "invalid_response" };
    }
  } catch {
    return { status: "unavailable" };
  }
}
