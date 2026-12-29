import "server-only";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getAuthOrigin } from "@/lib/auth/config";
import { authDestination } from "@/lib/auth/routes";

export async function redirectToConfiguredAuthOrigin(
  path: "/auth/login" | "/auth/signup" | "/auth/forgot-password" | "/auth/verify",
  next?: unknown,
) {
  if (process.env.NODE_ENV !== "development") return;
  const origin = getAuthOrigin();
  if (!origin?.startsWith("http:")) return;

  const host = (await headers()).get("host");
  const destination = new URL(path, origin);
  if (
    !host ||
    host === destination.host ||
    !/^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/.test(host)
  )
    return;

  // Page redirects preserve the absolute origin even when the dev proxy normalizes loopback URLs.
  if (next) destination.searchParams.set("next", authDestination(next));
  redirect(destination.href);
}
