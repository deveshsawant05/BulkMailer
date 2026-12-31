"use server";

import { z } from "zod";
import { businessRequest, getEndpoint } from "@/lib/backend/client";

const id = z.uuid();
const image = z.strictObject({
  kind: z.literal("image"),
  size: z
    .number()
    .int()
    .min(1)
    .max(5 * 1024 * 1024),
});
const upload = z.strictObject({
  kind: z.literal("upload"),
  campaign: id,
  size: z.number().int().min(1).max(10_000_000),
  metadata: z.strictObject({
    filename: z.string().max(255),
    relativePath: z.string().max(1024).nullable(),
    common: z.boolean(),
  }),
});
const download = z.strictObject({
  kind: z.literal("download"),
  campaign: id,
  file: id,
  preview: z.boolean(),
});
const request = z.discriminatedUnion("kind", [image, upload, download]);

export async function authorizeFileTransfer(input: z.input<typeof request>) {
  if (process.env.BULKMAILER_DIRECT_FILE_TRANSFERS !== "true") return null;
  const parsed = request.safeParse(input);
  if (!parsed.success) return { error: "Invalid file transfer request." };
  const data = parsed.data;
  try {
    let path: string;
    let payload: unknown;
    if (data.kind === "image") {
      path = "template-images";
      payload = { size: data.size };
    } else if (data.kind === "upload") {
      path = "campaigns/" + data.campaign + "/attachments";
      payload = { size: data.size, metadata: data.metadata };
    } else {
      path = "campaigns/" + data.campaign + "/attachments/" + data.file + "/content";
      payload = { preview: data.preview };
    }
    const endpoint = getEndpoint("/api/v1/" + path);
    if (!endpoint || endpoint.protocol !== "https:")
      throw new Error("File transfers are unavailable.");
    const ticket = await businessRequest(
      z.object({ grant: z.string() }),
      path + "/grant",
      "POST",
      payload,
    );
    if (data.kind === "download" && data.preview) endpoint.searchParams.set("preview", "1");
    return { url: endpoint.href, grant: ticket.grant };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "File transfers are unavailable." };
  }
}
