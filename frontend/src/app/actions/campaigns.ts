"use server";

import { revalidatePath } from "next/cache";
import { businessRequest, persistenceResult, usesExpressPersistence } from "@/lib/backend/client";
import { getAuthenticatedUserId } from "@/lib/supabase/identity";

type CampaignInput = {
  name: string;
  description?: string;
  template_id?: string;
  gmail_connection_id: string;
  subject_template: string;
  body_template: string;
  status?: string;
  recipients?: string;
};

export async function getGmailConnections() {
  try {
    if (usesExpressPersistence()) {
      const data = await businessRequest(persistenceResult.senders, "gmail-connections");
      return { success: true, data };
    }
    const { supabase, userId } = await getAuthenticatedUserId();

    const { data, error } = await supabase
      .from("gmail_connections")
      .select("id, gmail_email")
      .eq("user_id", userId);

    if (error) {
      return { success: false, error: error.message, data: [] };
    }

    return { success: true, data: data ?? [] };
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
    .split(",")
    .map((email) => email.trim())
    .filter((email) => email.length > 0);
  return [...new Set(emails)];
}

export async function createCampaign(input: CampaignInput) {
  try {
    if (
      !input.name ||
      !input.subject_template ||
      !input.gmail_connection_id ||
      !input.body_template
    ) {
      return {
        success: false,
        error: "Campaign name, subject, body, and sender account are required.",
      };
    }

    if (usesExpressPersistence()) {
      const data = await businessRequest(persistenceResult.campaign, "campaigns", "POST", {
        name: input.name,
        description: input.description,
        template_id: input.template_id || null,
        gmail_connection_id: input.gmail_connection_id,
        subject_template: input.subject_template,
        body_template: input.body_template,
        recipients: parseRecipients(input.recipients),
      });
      revalidatePath("/campaigns");
      revalidatePath("/dashboard");
      return { success: true, data };
    }

    const { supabase } = await getAuthenticatedUserId();
    const { data: campaign, error: campaignError } = await supabase.rpc("create_campaign_draft", {
      campaign_name: input.name,
      campaign_description: input.description ?? "",
      selected_template_id: input.template_id || null,
      sender_id: input.gmail_connection_id,
      subject: input.subject_template,
      body: input.body_template,
      recipients: parseRecipients(input.recipients),
    });

    if (campaignError) {
      return { success: false, error: campaignError.message };
    }

    revalidatePath("/campaigns");
    revalidatePath("/dashboard");

    return { success: true, data: campaign };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : "Failed to create campaign.",
    };
  }
}

export async function getCampaigns() {
  try {
    if (usesExpressPersistence()) {
      const data = await businessRequest(persistenceResult.campaigns, "campaigns");
      return { success: true, data };
    }
    const { supabase, userId } = await getAuthenticatedUserId();

    const { data, error } = await supabase
      .from("campaigns")
      .select("*, templates(name)")
      .eq("user_id", userId)
      .order("updated_at", { ascending: false });

    if (error) {
      return { success: false, error: error.message, data: [] };
    }

    return { success: true, data: data ?? [] };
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
    if (usesExpressPersistence()) {
      const data = await businessRequest(
        persistenceResult.campaign,
        `campaigns/${encodeURIComponent(id)}`,
      );
      return { success: true, data };
    }
    const { supabase, userId } = await getAuthenticatedUserId();

    const { data, error } = await supabase
      .from("campaigns")
      .select("*, templates(name)")
      .eq("id", id)
      .eq("user_id", userId)
      .single();

    if (error) {
      return { success: false, error: error.message, data: null };
    }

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
    if (usesExpressPersistence()) {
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
          recipients:
            input.recipients === undefined ? undefined : parseRecipients(input.recipients),
        },
      );
      revalidatePath("/campaigns");
      revalidatePath(`/campaigns/${id}`);
      revalidatePath("/dashboard");
      return { success: true, data };
    }
    const { supabase, userId } = await getAuthenticatedUserId();

    if (!input.name || !input.subject_template) {
      return {
        success: false,
        error: "Campaign name and subject line are required.",
      };
    }

    const payload: any = {
      name: input.name,
      description: input.description ?? "",
      template_id: input.template_id || null,
      subject_template: input.subject_template,
    };

    if (input.body_template) payload.body_template = input.body_template;
    if (input.gmail_connection_id) payload.gmail_connection_id = input.gmail_connection_id;
    if (input.status) payload.status = input.status.toUpperCase();

    // We don't update recipients here easily without a diff or delete/re-insert
    // Let's assume updating recipients happens separately or we just update count if provided
    if (input.recipients !== undefined) {
      const recipientsList = parseRecipients(input.recipients);
      payload.recipient_count = recipientsList.length;

      // Basic delete and re-insert for simplicity in this prototype
      await supabase.from("campaign_recipients").delete().eq("campaign_id", id);
      if (recipientsList.length > 0) {
        const recipientPayloads = recipientsList.map((email, index) => ({
          campaign_id: id,
          row_index: index,
          recipient_email: email,
          variables: {},
        }));
        await supabase.from("campaign_recipients").insert(recipientPayloads);
      }
    }

    const { data, error } = await supabase
      .from("campaigns")
      .update(payload)
      .eq("id", id)
      .eq("user_id", userId)
      .select()
      .single();

    if (error) {
      return { success: false, error: error.message };
    }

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
    if (usesExpressPersistence()) {
      await businessRequest(
        persistenceResult.empty,
        `campaigns/${encodeURIComponent(id)}`,
        "DELETE",
      );
      revalidatePath("/campaigns");
      revalidatePath("/dashboard");
      return { success: true };
    }
    const { supabase, userId } = await getAuthenticatedUserId();

    const { error } = await supabase.from("campaigns").delete().eq("id", id).eq("user_id", userId);

    if (error) {
      return { success: false, error: error.message };
    }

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
