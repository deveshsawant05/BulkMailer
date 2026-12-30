import { z } from "zod";
import { isAuthRequestOrigin } from "@/lib/auth/config";
import { businessRequest } from "@/lib/backend/client";
import {
  googleRedirect,
  senderOperation,
  senderRedirect,
  senderResponse,
} from "@/lib/gmail/sender-bff";

const input = z.discriminatedUnion("operation", [
  z.strictObject({ operation: z.literal("connect") }),
  z.strictObject({ operation: z.enum(["reconnect", "verify", "disconnect"]), id: z.uuid() }),
  z.strictObject({ operation: z.literal("name"), id: z.uuid(), displayName: z.string().max(100) }),
]);

export async function POST(request: Request) {
  if (!isAuthRequestOrigin(request.headers.get("origin")))
    return senderResponse("Invalid origin.", 403);
  if (request.headers.get("content-type")?.split(";")[0] !== "application/x-www-form-urlencoded")
    return senderResponse("Invalid form.", 400);
  const length = Number(request.headers.get("content-length"));
  if (!Number.isSafeInteger(length) || length < 1 || length > 4096)
    return senderResponse("Invalid form.", 400);
  const encoded = await request.text().catch(() => "");
  if (encoded.length > 4096) return senderResponse("Invalid form.", 400);
  const fields = new URLSearchParams(encoded);
  if ([...fields.keys()].some((key) => fields.getAll(key).length !== 1))
    return senderResponse("Invalid form.", 400);
  const checked = input.safeParse(Object.fromEntries(fields));
  if (!checked.success) return senderResponse("Invalid form.", 400);
  const form = checked.data;
  try {
    if (form.operation === "connect" || form.operation === "reconnect") {
      const connectionId = form.operation === "reconnect" ? form.id : undefined;
      const { status, url } = await senderOperation("gmail/oauth/start", { connectionId });
      return status === "redirect" ? googleRedirect(url) : senderRedirect(status);
    }
    if (form.operation === "name") {
      await businessRequest(z.object({ id: z.uuid() }), "gmail-senders/" + form.id, "PUT", {
        displayName: form.displayName,
      });
      return senderRedirect("name_saved");
    }
    const { status } = await senderOperation("gmail/" + form.id + "/" + form.operation, {});
    return senderRedirect(status);
  } catch {
    return senderRedirect("unavailable");
  }
}
