"use server";

import { revalidatePath } from "next/cache";
import { businessRequest, persistenceResult } from "@/lib/backend/client";

type CampaignInput = {
  name: string;
  description?: string;
  template_id?: string;
  gmail_connection_id?: string;
  subject_template?: string;
  body_template?: string;
  status?: string;
  recipients?: string;
  recipient_sources?: { contacts: string[]; lists: string[] };
};

export async function getGmailConnections() {
  try {
    const data = await businessRequest(persistenceResult.senders, "gmail-connections");
    return { success: true, data };
  } catch (error) {
    return {
      success: false,
      data: [],
      error: error instanceof Error ? error.message : "Failed to load gmail connections.",
    };
  }
}

function parseRecipients(recipientsStr?: string) {
  if (!recipientsStr) return [];
  const emails = recipientsStr
    .split(/[,\r\n]+/)
    .map((email) => email.trim())
    .filter((email) => email.length > 0);
  return [...new Set(emails)];
}

export async function createCampaign(input: CampaignInput) {
  try {
    if (!input.name || (!input.template_id && (!input.subject_template || !input.body_template))) {
      return {
        success: false,
        error: "Campaign name, subject, and body are required.",
      };
    }

    const data = await businessRequest(persistenceResult.campaign, "campaigns", "POST", {
      name: input.name,
      description: input.description,
      template_id: input.template_id || null,
      gmail_connection_id: input.gmail_connection_id || null,
      subject_template: input.template_id ? undefined : input.subject_template,
      body_template: input.template_id ? undefined : input.body_template,
      recipients: parseRecipients(input.recipients),
      recipient_sources: input.recipient_sources,
    });
    revalidatePath("/campaigns");
    revalidatePath("/dashboard");
    return { success: true, data };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : "Failed to create campaign.",
    };
  }
}

export async function getCampaigns() {
  try {
    const data = await businessRequest(persistenceResult.campaigns, "campaigns");
    return { success: true, data };
  } catch (error) {
    return {
      success: false,
      data: [],
      error: error instanceof Error ? error.message : "Failed to load campaigns.",
    };
  }
}

export async function getCampaignById(id: string) {
  try {
    const data = await businessRequest(
      persistenceResult.campaign,
      `campaigns/${encodeURIComponent(id)}`,
    );
    return { success: true, data };
  } catch (error) {
    return {
      success: false,
      data: null,
      error: error instanceof Error ? error.message : "Failed to load campaign.",
    };
  }
}

export async function updateCampaign(id: string, input: CampaignInput) {
  try {
    const data = await businessRequest(
      persistenceResult.campaign,
      `campaigns/${encodeURIComponent(id)}`,
      "PUT",
      {
        name: input.name,
        description: input.description,
        template_id: input.template_id || null,
        gmail_connection_id: input.gmail_connection_id || undefined,
        subject_template: input.subject_template,
        body_template: input.body_template || undefined,
        recipients: input.recipients === undefined ? undefined : parseRecipients(input.recipients),
      },
    );
    revalidatePath("/campaigns");
    revalidatePath(`/campaigns/${id}`);
    revalidatePath("/dashboard");
    return { success: true, data };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : "Failed to update campaign.",
    };
  }
}

export async function deleteCampaign(id: string) {
  try {
    await businessRequest(persistenceResult.empty, `campaigns/${encodeURIComponent(id)}`, "DELETE");
    revalidatePath("/campaigns");
    revalidatePath("/dashboard");
    return { success: true };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : "Failed to delete campaign.",
    };
  }
}
