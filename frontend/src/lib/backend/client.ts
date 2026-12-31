import "server-only";

import { isAuthSessionMissingError } from "@supabase/supabase-js";
import { z } from "zod";
import { parseConfigUrl } from "@/lib/config/public-validation.cjs";
import { createClient } from "@/lib/supabase/server";

const REQUEST_TIMEOUT_MS = 3_000;

type IdentityResult =
  | { status: "authenticated"; userId: string }
  | { status: "unauthenticated" | "forbidden" | "unavailable" | "invalid_response" };

export function getEndpoint(path = "/api/v1/me"): URL | undefined {
  const base = process.env.BACKEND_BASE_URL;
  if (!base || !/^https?:\/\/[^/%]+\/?$/i.test(base)) return;
  const localHttp = process.env.NODE_ENV === "development" || process.env.NODE_ENV === "test";
  const url = parseConfigUrl(base, localHttp);
  if (url) return new URL(path, url);
}

const id = z.uuid();
const template = z.object({
  id,
  user_id: id.nullable(),
  category_slug: z.string().nullable().optional(),
  editor_kind: z.enum(["standard", "visual"]).optional(),
  editor_content: z.record(z.string(), z.unknown()).nullable().optional(),
  revision: z.number().optional(),
  favourite: z.boolean().optional(),
  variables: z
    .array(
      z.object({
        key: z.string(),
        fallback: z.string().nullable(),
        required: z.boolean().optional(),
      }),
    )
    .optional(),
  name: z.string(),
  description: z.string().nullable(),
  subject_template: z.string(),
  body_template: z.string(),
  created_at: z.string(),
  updated_at: z.string(),
});
const campaign = z.object({
  id,
  user_id: id,
  template_id: id.nullable(),
  gmail_connection_id: id.nullable(),
  preparation_step: z.number().int().optional(),
  settings_revision: z.number().int().optional(),
  sender_display_name: z.string().nullable().optional(),
  name: z.string(),
  description: z.string(),
  subject_template: z.string(),
  body_template: z.string(),
  status: z.enum(["DRAFT", "QUEUED", "PROCESSING", "PAUSED", "COMPLETED", "FAILED"]),
  recipient_count: z.number().int(),
  sent_count: z.number().int(),
  failed_count: z.number().int(),
  scheduled_at: z.string().nullable(),
  started_at: z.string().nullable(),
  finished_at: z.string().nullable(),
  created_at: z.string(),
  updated_at: z.string(),
  source_template_name: z.string().nullable().optional(),
  templates: z.object({ name: z.string() }).nullable().optional(),
});
export type Template = z.infer<typeof template>;

export const persistenceResult = {
  templates: z.array(template),
  template,
  campaigns: z.array(campaign),
  campaign,
  senders: z.array(z.object({ id, gmail_email: z.string() })),
  stats: z.object({
    totalCampaigns: z.number().int(),
    activeCampaigns: z.number().int(),
    totalTemplates: z.number().int(),
    totalRecipients: z.number().int(),
  }),
  recentTemplates: z.array(
    template
      .pick({ id: true, name: true, description: true, updated_at: true })
      .extend({ usage_count: z.number().int() }),
  ),
  empty: z.null(),
};

export async function persistenceFetch(
  path: string,
  method: string,
  body?: unknown,
  metadata?: string,
) {
  // Read the request cookies even when the backend origin is unavailable at build time.
  const supabase = await createClient();
  const endpoint = getEndpoint(`/api/v1/${path}`);
  if (!endpoint) throw new Error("Application data is temporarily unavailable.");
  const { data, error } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (error || !token) throw new Error("Sign in to continue.");
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    Accept: "application/json",
  };
  if (metadata) headers["X-Attachment-Metadata"] = metadata;
  if (body !== undefined)
    headers["Content-Type"] =
      body instanceof Uint8Array ? "application/octet-stream" : "application/json";
  const response = await fetch(endpoint, {
    method,
    headers,
    body:
      body instanceof Uint8Array
        ? new Uint8Array(body)
        : body === undefined
          ? undefined
          : JSON.stringify(body),
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(metadata ? 30000 : path.includes("/attachments/") ? 20000 : 10000),
  }).catch(() => {
    throw new Error("Application data is temporarily unavailable.");
  });
  if (!response.ok) {
    if (response.status !== 409 && response.status !== 400) await response.body?.cancel();
    if (response.status === 401) throw new Error("Sign in to continue.");
    if (response.status === 403) throw new Error("Access to this data is restricted.");
    if (response.status === 404) throw new Error("The requested item was not found.");
    if (response.status === 409 || response.status === 400) {
      const error = z
        .object({ error: z.object({ code: z.string() }) })
        .safeParse(await response.json().catch(() => null));
      switch (error.data?.error.code) {
        case "RECIPIENT_CONFLICT":
          throw new Error("Resolve the duplicate recipient or field before saving.");
        case "RECIPIENT_STALE":
          throw new Error("Recipients changed in another tab. Reload before saving.");
        case "DRAFT_STALE":
          throw new Error("Campaign settings changed in another tab. Reload before saving.");
        case "REVIEW_STALE":
          throw new Error("Campaign data changed. Validate the draft again.");
        case "ATTACHMENT_CLEANUP_PENDING":
          throw new Error(
            "Remove campaign attachments and wait for cleanup before deleting this draft.",
          );
        case "INVALID_RECIPIENT":
          throw new Error("Correct or exclude invalid email addresses.");
        case "INVALID_RECIPIENT_FILE":
          throw new Error("Check CSV quoting, delimiters and cell sizes.");
        case "SAVE_CONFLICT":
          throw new Error("This template changed in another editor. Your changes are still here.");
      }
      throw new Error(
        metadata ? "Check the filename, file type and file contents." : "Check the supplied data.",
      );
    }
    if (response.status === 422)
      throw new Error(
        metadata
          ? "You have reached your 250 MB attachment allowance."
          : "You have reached your 50 MiB image allowance.",
      );
    if (response.status === 413)
      throw new Error(
        "This batch exceeds the processing limit. Use a smaller batch or narrower filter.",
      );
    throw new Error("Application data is temporarily unavailable.");
  }
  return response;
}

export async function businessRequest<T>(
  schema: z.ZodType<T>,
  path: string,
  method = "GET",
  body?: unknown,
): Promise<T> {
  const response = await persistenceFetch(path, method, body);
  const output = z.object({ data: schema }).safeParse(await response.json().catch(() => null));
  if (!output.success) throw new Error("Invalid application data response.");
  return output.data.data;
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
