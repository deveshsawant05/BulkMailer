"use server";

import { revalidatePath } from "next/cache";

import { businessRequest, persistenceResult, usesExpressPersistence } from "@/lib/backend/client";
import { getAuthenticatedUserId } from "@/lib/supabase/identity";

type TemplateInput = {
  name?: string;
  description?: string;
  subject_template?: string;
  body_template?: string;
};

function normalizeTemplateInput(input: TemplateInput) {
  return {
    name: input.name?.trim() ?? "",
    description: input.description?.trim() ?? "",
    subject_template: input.subject_template?.trim() ?? "",
    body_template: input.body_template ?? "",
  };
}

export async function createTemplate(input: TemplateInput) {
  try {
    const template = normalizeTemplateInput(input);

    if (!template.name || !template.subject_template || !template.body_template) {
      return {
        success: false,
        error: "Template name, subject, and body are required.",
      };
    }

    if (usesExpressPersistence()) {
      const data = await businessRequest(persistenceResult.template, "templates", "POST", template);
      revalidatePath("/templates");
      return { success: true, data };
    }
    const { supabase, userId } = await getAuthenticatedUserId();
    const { data, error } = await supabase
      .from("templates")
      .insert({
        user_id: userId,
        ...template,
      })
      .select()
      .single();

    if (error) {
      return { success: false, error: error.message };
    }

    revalidatePath("/templates");

    return { success: true, data };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : "Failed to create template.",
    };
  }
}

export async function getTemplates() {
  try {
    if (usesExpressPersistence()) {
      const data = await businessRequest(persistenceResult.templates, "templates");
      return { success: true, data };
    }
    const { supabase, userId } = await getAuthenticatedUserId();

    const { data, error } = await supabase
      .from("templates")
      .select(
        "id, user_id, name, description, subject_template, body_template, created_at, updated_at",
      )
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
      error: error instanceof Error ? error.message : "Failed to load templates.",
    };
  }
}

export async function getTemplateChoices() {
  const result = await getTemplates();
  return {
    ...result,
    data: result.data.map(({ id, name, subject_template, body_template }) => ({
      id,
      name,
      subject_template,
      body_template,
    })),
  };
}

export async function getTemplateById(id: string) {
  try {
    if (usesExpressPersistence()) {
      const data = await businessRequest(
        persistenceResult.template,
        `templates/${encodeURIComponent(id)}`,
      );
      return { success: true, data };
    }
    const { supabase, userId } = await getAuthenticatedUserId();

    const { data, error } = await supabase
      .from("templates")
      .select(
        "id, user_id, name, description, subject_template, body_template, created_at, updated_at",
      )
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
      error: error instanceof Error ? error.message : "Failed to load template.",
    };
  }
}

export async function updateTemplate(id: string, input: TemplateInput) {
  try {
    const template = normalizeTemplateInput(input);

    if (!template.name || !template.subject_template || !template.body_template) {
      return {
        success: false,
        error: "Template name, subject, and body are required.",
      };
    }

    if (usesExpressPersistence()) {
      const data = await businessRequest(
        persistenceResult.template,
        `templates/${encodeURIComponent(id)}`,
        "PUT",
        template,
      );
      revalidatePath("/templates");
      revalidatePath(`/templates/${id}/edit`);
      return { success: true, data };
    }
    const { supabase, userId } = await getAuthenticatedUserId();
    const { data, error } = await supabase
      .from("templates")
      .update(template)
      .eq("id", id)
      .eq("user_id", userId)
      .select()
      .single();

    if (error) {
      return { success: false, error: error.message };
    }

    revalidatePath("/templates");
    revalidatePath(`/templates/${id}/edit`);

    return { success: true, data };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : "Failed to update template.",
    };
  }
}

export async function deleteTemplate(id: string) {
  try {
    if (usesExpressPersistence()) {
      await businessRequest(
        persistenceResult.empty,
        `templates/${encodeURIComponent(id)}`,
        "DELETE",
      );
      revalidatePath("/templates");
      return { success: true };
    }
    const { supabase, userId } = await getAuthenticatedUserId();

    const { error } = await supabase.from("templates").delete().eq("id", id).eq("user_id", userId);

    if (error) {
      return { success: false, error: error.message };
    }

    revalidatePath("/templates");

    return { success: true };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : "Failed to delete template.",
    };
  }
}
