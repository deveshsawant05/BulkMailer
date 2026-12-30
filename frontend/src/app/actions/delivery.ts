"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { businessRequest } from "@/lib/backend/client";

const progressSchema = z.object({
  mode: z.enum(["synthetic", "controlled"]),
  state: z.enum(["active", "finished"]),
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
      },
    );
  } catch (error) {
    return error instanceof Error ? error.message : "Could not launch the simulation.";
  }
  revalidatePath("/campaigns");
  redirect(`/campaigns/${id}`);
}

export async function getDeliveryProgress(id: string, q = "", after = -1) {
  try {
    const search = new URLSearchParams({ q: z.string().max(320).parse(q), after: String(after) });
    return await businessRequest(
      progressSchema,
      `campaigns/${z.uuid().parse(id)}/delivery?${search}`,
    );
  } catch {
    return null;
  }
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
