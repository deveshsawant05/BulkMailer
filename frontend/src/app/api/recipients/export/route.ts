import { z } from "zod";
import { businessRequest } from "@/lib/backend/client";
import { contactParams } from "@/lib/recipients/model";

const query = z.object({
  campaign: z.uuid().optional(),
  blank: z.literal("1").optional(),
  list: z.uuid().optional(),
  tag: z.uuid().optional(),
  sort: z.enum(["asc", "desc"]).optional(),
});

export async function GET(request: Request) {
  const filters = query.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  const headers = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
  if (!filters.success) return new Response("Check the export filters.", { status: 400, headers });
  const { campaign, blank, ...contactFilter } = filters.data;
  const path = campaign
    ? `campaigns/${campaign}/recipients/export?blank=${blank ?? "0"}`
    : "contacts/export?" + contactParams(contactFilter);
  try {
    const data = await businessRequest(z.string(), path);
    const filename = campaign
      ? blank
        ? "recipient-template.csv"
        : "campaign-recipients.csv"
      : "contacts.csv";
    return new Response(data, {
      headers: {
        ...headers,
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${filename}"`,
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "The export could not be prepared.";
    const status =
      message === "Sign in to continue."
        ? 401
        : message === "Access to this data is restricted."
          ? 403
          : message === "The requested item was not found."
            ? 404
            : message.startsWith("This batch")
              ? 413
              : 503;
    return new Response(message, { status, headers });
  }
}
