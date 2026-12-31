"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { businessRequest } from "@/lib/backend/client";

const progressSchema = z.object({
  mode: z.enum(["synthetic", "controlled"]),
  state: z.enum(["active", "finished"]),
  lifecycle: z
    .object({
      state: z.enum(["ready", "paused", "cancelled", "missed", "reconnect"]),
      eligibleAt: z.string(),
      timeZone: z.string().nullable(),
      firstAuthorizedAt: z.string().nullable(),
      quotaWaitUntil: z.string().nullable(),
      providerWaitUntil: z.string().nullable(),
      archivedAt: z.string().nullable(),
      stopping: z.boolean(),
    })
    .optional(),
  counts: z.record(z.string(), z.number().int().nonnegative()),
  rows: z.array(
    z.object({
      position: z.number().int().nonnegative(),
      address: z.string(),
      state: z.string(),
    }),
  ),
});

export async function launchCampaign(id: string, _previous: string, data: FormData) {
  try {
    const timing = z.enum(["now", "scheduled"]).parse(data.get("timing"));
    const timeZone = data.get("timeZone");
    const occurrence = data.get("occurrence");
    const schedule =
      timing === "scheduled"
        ? {
            localTime: data.get("localTime"),
            timeZone: z.string().trim().min(1, "Enter an IANA time zone.").parse(timeZone),
            occurrence: occurrence || undefined,
          }
        : undefined;
    await businessRequest(
      z.object({ id: z.uuid(), mode: z.enum(["synthetic", "controlled"]) }),
      `campaigns/${z.uuid().parse(id)}/launch`,
      "POST",
      {
        evidence: data.get("evidence"),
        sender: data.get("sender"),
        messages: Number(data.get("messages")),
        addresses: Number(data.get("addresses")),
        acknowledged: data.get("confirmed") === "on",
        mode: data.get("mode"),
        schedule,
      },
    );
  } catch (error) {
    return error instanceof Error ? error.message : "Could not queue the campaign.";
  }
  revalidatePath("/campaigns");
  redirect(`/campaigns/${id}`);
}

export async function getDeliveryProgress(id: string, q = "", after = -1) {
  try {
    const search = new URLSearchParams({ q: z.string().max(320).parse(q), after: String(after) });
    const progress = await businessRequest(
      progressSchema,
      `campaigns/${z.uuid().parse(id)}/delivery?${search}`,
    );
    const checkedAt = Date.now();
    const waiting = (value?: string | null) => Boolean(value && Date.parse(value) > checkedAt);
    return {
      ...progress,
      waitingForQuota: waiting(progress.lifecycle?.quotaWaitUntil),
      waitingForProvider: waiting(progress.lifecycle?.providerWaitUntil),
    };
  } catch {
    return null;
  }
}

export async function getCampaignDeliverySettings(id: string) {
  return businessRequest(
    z.object({
      timeZone: z.string().nullable(),
      capacity: z
        .object({
          limit: z.number(),
          recorded: z.number(),
          reserved: z.number(),
          remaining: z.number(),
        })
        .nullable()
        .optional(),
    }),
    `campaigns/${z.uuid().parse(id)}/delivery-time-zone`,
  );
}

export async function changeCampaignDelivery(id: string, _previous: string, form: FormData) {
  try {
    const action = z
      .enum(["pause", "resume", "cancel", "draft", "archive"])
      .parse(form.get("action"));
    if ((action === "cancel" || action === "draft") && form.get("confirmed") !== "on")
      return "Confirm that you want to stop this execution.";
    await businessRequest(
      z.object({ id: z.uuid() }),
      `campaigns/${z.uuid().parse(id)}/delivery-lifecycle`,
      "POST",
      { action },
    );
  } catch (error) {
    return error instanceof Error ? error.message : "Could not change the campaign.";
  }
  revalidatePath("/campaigns");
  redirect(`/campaigns/${id}`);
}

const testPreview = z.object({
  destination: z.string(),
  sender: z.string(),
  recipient: z.uuid(),
  evidence: z.string(),
  files: z.array(z.object({ id: z.uuid(), filename: z.string(), available: z.boolean() })),
  progress: z.object({ state: z.string(), address: z.string() }).nullable(),
});

export async function previewCampaignTest(id: string, recipient: string) {
  try {
    const data = await businessRequest(
      testPreview,
      `campaigns/${z.uuid().parse(id)}/test-delivery?recipient=${z.uuid().parse(recipient)}`,
    );
    return { data, error: "" };
  } catch (error) {
    return {
      data: null,
      error: error instanceof Error ? error.message : "Could not prepare the test.",
    };
  }
}

export async function launchCampaignTest(
  id: string,
  _previous: { error: string; id: string },
  form: FormData,
) {
  try {
    const result = await businessRequest(
      z.object({ id: z.uuid() }),
      `campaigns/${z.uuid().parse(id)}/test-delivery`,
      "POST",
      {
        destination: form.get("destination"),
        evidence: form.get("evidence"),
        recipient: form.get("recipient"),
        attachments: form.get("attachments") === "on",
        confirmed: form.get("confirmed") === "on",
      },
    );
    return { id: result.id, error: "" };
  } catch (error) {
    return { id: "", error: error instanceof Error ? error.message : "Could not queue the test." };
  }
}

export async function createRecoveryDraft(id: string, _previous: string) {
  let draft;
  try {
    draft = await businessRequest(
      z.object({ id: z.uuid() }),
      `campaigns/${z.uuid().parse(id)}/recovery-draft`,
      "POST",
    );
  } catch (error) {
    return error instanceof Error ? error.message : "Could not create the recovery draft.";
  }
  revalidatePath("/campaigns");
  redirect(`/campaigns/${draft.id}`);
}
