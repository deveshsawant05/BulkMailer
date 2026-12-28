export const DEFAULT_AUTH_DESTINATION = "/dashboard";

const AUTH_DESTINATIONS = new Set([
  DEFAULT_AUTH_DESTINATION,
  "/dashboard/analytics",
  "/settings",
  "/templates",
  "/templates/new",
  "/campaigns",
  "/campaigns/create",
]);

export function authDestination(value: unknown): string {
  return typeof value === "string" && AUTH_DESTINATIONS.has(value)
    ? value
    : DEFAULT_AUTH_DESTINATION;
}

const CALLBACK_FIELDS = new Set(["code", "next", "error", "error_code", "error_description"]);

export function parseOAuthCallback(params: URLSearchParams) {
  const fields = new Map<string, string>();
  for (const [key, value] of params) {
    if (!CALLBACK_FIELDS.has(key) || fields.has(key) || value.length > 1024) return;
    fields.set(key, value);
  }

  const code = fields.get("code");
  if (fields.has("error") || fields.has("error_code") || fields.has("error_description")) return;
  if (!code || !/^[A-Za-z0-9_-]{16,512}$/.test(code)) return;
  return { code, next: authDestination(fields.get("next")) };
}
