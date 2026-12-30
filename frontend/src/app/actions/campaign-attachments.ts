"use server";

import { z } from "zod";
import { businessRequest } from "@/lib/backend/client";
import type { AttachmentOverview } from "@/lib/recipients/attachments";

const id = z.uuid();
const overview = z.object({
  maxEncodedBytes: z.number(),
  files: z.array(
    z.object({
      id,
      filename: z.string(),
      relativePath: z.string().nullable(),
      common: z.boolean(),
      available: z.boolean(),
      state: z.string(),
      mimeType: z.string().nullable(),
      sizeBytes: z.number(),
      assignments: z.number(),
    }),
  ),
  rows: z.array(
    z.object({
      id,
      included: z.boolean(),
      ids: z.array(id),
      suggestions: z.array(id),
      unavailable: z.array(id),
      issues: z.array(z.object({ name: z.string(), status: z.string() })),
      count: z.number(),
      storedBytes: z.number(),
      encodedBodyBytes: z.number(),
      tooLarge: z.boolean(),
    }),
  ),
});

const path = (campaign: string) => `campaigns/${id.parse(campaign)}/attachments`;
async function result<T>(operation: () => Promise<T>) {
  try {
    return { data: await operation(), error: null };
  } catch (error) {
    return {
      data: null,
      error: error instanceof Error ? error.message : "Attachment request failed.",
    };
  }
}

export async function getCampaignAttachments(campaign: string) {
  return result<AttachmentOverview>(() => businessRequest(overview, path(campaign)));
}

export async function mapCampaignAttachments(
  campaign: string,
  recipient: string,
  ids: string[],
  automatic: boolean,
) {
  return result(() =>
    businessRequest(z.null(), path(campaign) + "/recipients/" + id.parse(recipient), "PUT", {
      ids: z.array(id).max(250).parse(ids),
      automatic: z.boolean().parse(automatic),
    }),
  );
}

export async function removeCampaignAttachment(campaign: string, file: string) {
  return result(() => businessRequest(z.null(), path(campaign) + "/" + id.parse(file), "DELETE"));
}

export async function matchCampaignAttachments(campaign: string) {
  return result(() =>
    businessRequest(z.object({ matched: z.number() }), path(campaign) + "/match", "POST"),
  );
}
