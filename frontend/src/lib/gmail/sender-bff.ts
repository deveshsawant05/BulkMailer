import "server-only";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getAuthOrigin } from "@/lib/auth/config";
import { businessRequest } from "@/lib/backend/client";

const messages = {
  saved: "Gmail authorized. Verify the sender before using it.",
  already_connected: "This Google account already has a connection.",
  disconnected: "Sender disconnected from BulkMailer.",
  accepted: "Gmail accepted the verification email.",
  rejected: "Gmail did not accept the verification email. Check the account and try again later.",
  uncertain: "Gmail did not confirm the result. Check the mailbox and wait before trying again.",
  reconnect_required: "Google authorization is no longer valid. Reconnect this sender.",
  wrong_mailbox: "Choose the same Google account when reconnecting this sender.",
  invalid_state: "This authorization expired or belongs to a different session. Start again.",
  start_again: "The sender changed while you were authorizing it. Start again.",
  cancelled: "Google authorization was cancelled.",
  grant_mismatch:
    "Google returned a different permission set. Reauthorize with the sender-only Google application.",
  unsupported: "Google could not verify a supported sender identity for this account.",
  provider_failed: "Google authorization could not be completed. Try again.",
  missing_refresh:
    "Google did not grant offline access. Reconnect and grant the requested permission.",
  try_later: "Too many attempts. Wait before trying again.",
  name_saved: "Sender display name saved.",
  unavailable: "This sender action is temporarily unavailable.",
} as const;
type Status = keyof typeof messages;
const result = z.object({ status: z.string(), url: z.string().optional() });
const safeHeaders = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };

export function senderNotice(status: string | undefined) {
  if (!status || !Object.hasOwn(messages, status)) return;
  return messages[status as Status];
}

export function senderRedirect(status: string) {
  const origin = getAuthOrigin();
  if (!origin) return senderResponse("Service unavailable.", 503);
  const location = new URL("/settings", origin);
  location.searchParams.set("status", senderNotice(status) ? status : "unavailable");
  return NextResponse.redirect(location, { status: 303, headers: safeHeaders });
}

export async function senderOperation(path: string, payload: unknown) {
  return businessRequest(result, path, "POST", payload);
}

export function senderResponse(message: string, status: number) {
  return new NextResponse(message, { status, headers: safeHeaders });
}

export function googleRedirect(value: string | undefined) {
  const url = URL.parse(value ?? "");
  if (
    url?.origin !== "https://accounts.google.com" ||
    url.pathname !== "/o/oauth2/v2/auth" ||
    url.username ||
    url.password ||
    url.hash
  )
    return senderRedirect("unavailable");
  return NextResponse.redirect(url, { status: 303, headers: safeHeaders });
}
