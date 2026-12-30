import { z } from "zod";
import { businessRequest } from "@/lib/backend/client";

const sender = z.object({
  id: z.uuid(),
  gmail_email: z.string(),
  display_name: z.string().nullable(),
  status: z.string(),
});

export async function getPreparationSenders() {
  return businessRequest(z.array(sender), "gmail-senders").catch(() => null);
}
