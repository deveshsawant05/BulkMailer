export const DEFAULT_AUTH_DESTINATION = "/dashboard";

const AUTH_DESTINATIONS = new Set([
  DEFAULT_AUTH_DESTINATION,
  "/dashboard/analytics",
  "/settings",
  "/notifications",
  "/recipients",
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

const CALLBACK_FIELDS = new Set([
  "code",
  "next",
  "sb_flow_id",
  "error",
  "error_code",
  "error_description",
]);

export function parseOAuthCallback(params: URLSearchParams) {
  const fields = new Map<string, string>();
  for (const [key, value] of params) {
    if (!CALLBACK_FIELDS.has(key) || fields.has(key) || value.length > 1024) return;
    fields.set(key, value);
  }

  const code = fields.get("code");
  const flowId = fields.get("sb_flow_id");
  if (fields.has("error") || fields.has("error_code") || fields.has("error_description")) return;
  if (!code || !/^[A-Za-z0-9_-]{16,512}$/.test(code)) return;
  if (flowId !== undefined && !/^[A-Za-z0-9_-]{8,64}$/.test(flowId)) return;
  return { code, flowId, next: authDestination(fields.get("next")) };
}
