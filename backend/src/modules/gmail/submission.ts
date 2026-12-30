import { z } from "zod";
import type { SendOutcome } from "./google.ts";
import { gmailMimeLimit } from "./message.ts";

const SEND_MEDIA_ENDPOINT =
  "https://gmail.googleapis.com/upload/gmail/v1/users/me/messages/send?uploadType=media";
const acceptance = z.object({ id: z.string().min(1).max(512) });

type SubmissionResult =
  { status: "accepted"; providerMessageId: string } | { status: Exclude<SendOutcome, "accepted"> };

// Call only after committing durable submission evidence. A timeout or lost response may
// follow acceptance and must never authorize a new submission.
export async function submitGmailMessage(
  accessToken: string,
  mime: Buffer,
  request: typeof fetch,
): Promise<SubmissionResult> {
  if (mime.length === 0 || mime.length > gmailMimeLimit) return { status: "rejected" };
  try {
    const response = await request(SEND_MEDIA_ENDPOINT, {
      method: "POST",
      headers: {
        Authorization: "Bearer " + accessToken,
        "Content-Type": "message/rfc822",
        "Content-Length": String(mime.length),
      },
      body: mime as Buffer<ArrayBuffer>,
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
    });
    if (response.ok) {
      const accepted = acceptance.safeParse(await response.json());
      return accepted.success
        ? { status: "accepted", providerMessageId: accepted.data.id }
        : { status: "uncertain" };
    }
    await response.body?.cancel();
    if (response.status === 401) return { status: "reconnect_required" };
    if ([400, 403, 404, 413, 415, 429].includes(response.status)) return { status: "rejected" };
  } catch {
    return { status: "uncertain" };
  }
  return { status: "uncertain" };
}
