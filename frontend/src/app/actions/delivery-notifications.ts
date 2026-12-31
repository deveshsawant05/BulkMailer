"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { businessRequest } from "@/lib/backend/client";

export async function updateDeliveryNotifications(form: FormData) {
  const action = form.get("action");
  try {
    const input =
      action === "read" || action === "unread"
        ? { action, id: z.uuid().parse(form.get("id")) }
        : action === "email"
          ? { action, category: form.get("category"), enabled: form.get("enabled") === "on" }
          : { action: z.literal("readAll").parse(action) };
    await businessRequest(
      z.object({ updated: z.literal(true) }),
      "delivery-notifications",
      "POST",
      input,
    );
  } catch {
    redirect("/notifications?update=failed");
  }
  revalidatePath("/notifications");
  redirect("/notifications");
}
