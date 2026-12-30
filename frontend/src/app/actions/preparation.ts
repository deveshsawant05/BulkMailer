"use server";

import { z } from "zod";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { businessRequest } from "@/lib/backend/client";
import { campaignReview } from "@/lib/recipients/model";

export async function savePreparation(id: string, revision: number, form: FormData) {
  try {
    const result = await businessRequest(
      z.object({ settings_revision: z.number().int() }),
      `campaigns/${encodeURIComponent(z.uuid().parse(id))}/preparation`,
      "PATCH",
      {
        name: form.get("name"),
        description: form.get("description"),
        sender: form.get("sender") || null,
        displayName: form.get("displayName"),
        step: Number(form.get("step")),
        revision,
      },
    );
    return { error: "", revision: result.settings_revision };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Could not save campaign.", revision };
  }
}

export async function savePreparationAndExit(id: string, revision: number, form: FormData) {
  const result = await savePreparation(id, revision, form);
  if (result.error) redirect(`/campaigns/${encodeURIComponent(id)}?save=failed`);
  revalidatePath("/campaigns");
  redirect("/campaigns");
}

export async function validateCampaign(id: string) {
  try {
    const data = await businessRequest(
      campaignReview,
      `campaigns/${encodeURIComponent(z.uuid().parse(id))}/validation`,
    );
    return { data, error: "" };
  } catch (error) {
    return {
      data: null,
      error: error instanceof Error ? error.message : "Could not validate campaign.",
    };
  }
}

export async function finishPreparation(id: string, evidence: string, acknowledged: boolean) {
  try {
    await businessRequest(
      z.null(),
      `campaigns/${encodeURIComponent(z.uuid().parse(id))}/prepared`,
      "POST",
      { evidence, acknowledged },
    );
    revalidatePath("/campaigns");
    return { error: "" };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Could not finish preparation." };
  }
}
