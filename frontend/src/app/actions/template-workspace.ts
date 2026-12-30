"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { businessRequest, persistenceResult } from "@/lib/backend/client";

const categories = z.array(z.object({ slug: z.string(), label: z.string() }));
const signature = z.object({ id: z.uuid(), name: z.string(), body_html: z.string() });
const uuid = (value: string) => z.uuid().parse(value);

export async function templateWorkspace() {
  try {
    const [personal, shared, groups] = await Promise.all([
      businessRequest(persistenceResult.templates, "templates"),
      businessRequest(persistenceResult.templates, "template-library"),
      businessRequest(categories, "template-categories"),
    ]);
    return { personal, shared, groups };
  } catch {
    return { error: "Templates could not be loaded. Refresh the page to retry." };
  }
}

export async function editorSettings() {
  try {
    const [groups, signatures] = await Promise.all([
      businessRequest(categories, "template-categories"),
      businessRequest(z.array(signature), "signatures"),
    ]);
    return { groups, signatures };
  } catch {
    return { error: "Categories and signatures could not be loaded." };
  }
}

export async function writeTemplate(id: string | undefined, payload: unknown) {
  try {
    const data = await businessRequest(
      persistenceResult.template,
      id ? "templates/" + uuid(id) : "templates",
      id ? "PUT" : "POST",
      payload,
    );
    revalidatePath("/templates");
    return { data };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Save failed." };
  }
}

export async function changeTemplate(
  id: string,
  operation: "rename" | "delete" | "copy" | "favourite",
  value?: string | boolean,
) {
  try {
    const path = "templates/" + uuid(id);
    let target: string | undefined;
    switch (operation) {
      case "copy":
        target = (await businessRequest(persistenceResult.template, path + "/copy", "POST")).id;
        break;
      case "rename":
        await businessRequest(persistenceResult.template, path, "PATCH", { name: value });
        break;
      case "favourite":
        await businessRequest(persistenceResult.empty, path + "/favourite", "PUT", {
          favourite: value,
        });
        break;
      case "delete":
        await businessRequest(persistenceResult.empty, path, "DELETE");
        break;
      default:
        throw new Error("Invalid action.");
    }
    revalidatePath("/templates");
    return { target };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Action failed." };
  }
}

export async function changeSignature(
  id: string | undefined,
  payload: { name: string; body_html: string } | null,
) {
  try {
    if (!payload) {
      if (!id) throw new Error("Choose a signature.");
      await businessRequest(persistenceResult.empty, "signatures/" + uuid(id), "DELETE");
    } else {
      await businessRequest(
        signature,
        id ? "signatures/" + uuid(id) : "signatures",
        id ? "PUT" : "POST",
        payload,
      );
    }
    return { signatures: await businessRequest(z.array(signature), "signatures") };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Signature could not be saved." };
  }
}

export async function uploadTemplateImage(form: FormData) {
  try {
    const file = form.get("image");
    if (!(file instanceof File) || file.size === 0 || file.size > 5 * 1024 * 1024) {
      throw new Error("Choose a PNG or JPEG up to 5 MiB.");
    }
    return await businessRequest(
      z.object({ url: z.url() }),
      "template-images",
      "POST",
      new Uint8Array(await file.arrayBuffer()),
    );
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Image upload failed." };
  }
}

export async function refreshCampaignTemplate(campaign: string, template: string) {
  try {
    await businessRequest(
      persistenceResult.campaign,
      "campaigns/" + uuid(campaign) + "/template",
      "PUT",
      { template_id: uuid(template) },
    );
    revalidatePath("/campaigns/" + campaign);
    return { success: true };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Template refresh failed." };
  }
}

export async function previewTemplate(payload: unknown) {
  try {
    return {
      preview: await businessRequest(
        z.object({ html: z.string(), subject: z.string() }),
        "template-preview",
        "POST",
        payload,
      ),
    };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Preview unavailable." };
  }
}
