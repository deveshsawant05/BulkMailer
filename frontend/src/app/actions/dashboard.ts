"use server";

import { z } from "zod";
import { revalidatePath } from "next/cache";

import { businessRequest, persistenceResult } from "@/lib/backend/client";

export async function getDashboardStats() {
  try {
    const data = await businessRequest(persistenceResult.stats, `dashboard/stats`);
    return { success: true, data };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : "Failed to load dashboard stats.",
    };
  }
}

export async function getRecentCampaigns(limit = 5) {
  try {
    const data = await businessRequest(
      persistenceResult.campaigns,
      `dashboard/campaigns?limit=${encodeURIComponent(limit)}`,
    );
    return { success: true, data };
  } catch (error) {
    return {
      success: false,
      data: [],
      error: error instanceof Error ? error.message : "Failed to load recent campaigns.",
    };
  }
}

export async function getRecentTemplates(limit = 5) {
  try {
    const data = await businessRequest(
      persistenceResult.recentTemplates,
      `dashboard/templates?limit=${encodeURIComponent(limit)}`,
    );
    return { success: true, data };
  } catch (error) {
    return {
      success: false,
      data: [],
      error: error instanceof Error ? error.message : "Failed to load recent templates.",
    };
  }
}

export async function getDashboardChecklist() {
  return businessRequest(
    z.object({
      dismissed: z.boolean(),
      template: z.boolean(),
      recipients: z.boolean(),
      sender: z.boolean(),
      draft: z.boolean(),
    }),
    "dashboard/checklist",
  ).catch(() => null);
}

export async function dismissDashboardChecklist() {
  await businessRequest(z.null(), "dashboard/checklist/dismiss", "POST");
  revalidatePath("/dashboard");
}
