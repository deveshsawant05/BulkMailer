"use server";

import { z } from "zod";
import { businessRequest } from "@/lib/backend/client";
import {
  catalog,
  contact,
  contactPage,
  contactParams,
  delimited,
  preview,
  workbook,
  type Contact,
  type ContactFilter,
  type RecipientRow,
} from "@/lib/recipients/model";

const id = (value: string) => encodeURIComponent(z.uuid().parse(value));

async function result<T>(request: () => Promise<T>) {
  try {
    return { data: await request(), error: null };
  } catch (error) {
    return { data: null, error: error instanceof Error ? error.message : "Request failed." };
  }
}

export async function getRecipientCatalog() {
  return result(() => businessRequest(catalog, "recipients/catalog"));
}
export async function findContacts(filter: ContactFilter) {
  const input = z
    .object({
      search: z.string().optional(),
      tag: z.uuid().optional(),
      list: z.uuid().optional(),
      sort: z.enum(["asc", "desc"]).optional(),
      after: z.string().optional(),
    })
    .parse(filter);
  return result(() => businessRequest(contactPage, "contacts?" + contactParams(input)));
}
export async function exportContacts(filter: ContactFilter) {
  const input = z.object({
    search: z.string().max(254).optional(),
    tag: z.uuid().optional(),
    list: z.uuid().optional(),
    sort: z.enum(["asc", "desc"]).optional(),
  });
  return result(() =>
    businessRequest(z.string(), "contacts/export?" + contactParams(input.parse(filter))),
  );
}

export async function parseRecipients(text: string, delimiter: "," | "\t", campaign = false) {
  return result(() =>
    businessRequest(delimited, "recipients/parse", "POST", { text, delimiter, campaign }),
  );
}
export async function checkExistingContacts(emails: string[]) {
  return result(() =>
    businessRequest(z.array(z.string()), "contacts/import/validate", "POST", { emails }),
  );
}
export async function importContacts(rows: RecipientRow[], mode: "skip" | "update", list?: string) {
  const counts = z.object({
    created: z.number(),
    updated: z.number(),
    skipped: z.number(),
    excluded: z.number(),
  });
  return result(() => businessRequest(counts, "contacts/import", "POST", { rows, mode, list }));
}
export async function editContact(contactId: string, input: Omit<Contact, "id">) {
  return result(() =>
    businessRequest(z.object({ id: z.uuid() }), "contacts/" + id(contactId), "PUT", input),
  );
}
export async function removeContact(contactId: string) {
  return result(() => businessRequest(z.null(), "contacts/" + id(contactId), "DELETE"));
}
export async function changeCatalog(
  kind: "fields" | "lists" | "tags",
  operation: "POST" | "PUT" | "DELETE",
  itemId?: string,
  input?: { name: string; key?: string },
) {
  return result(() => {
    const validKind = z.enum(["fields", "lists", "tags"]).parse(kind);
    const method = z.enum(["POST", "PUT", "DELETE"]).parse(operation);
    const path = "recipients/" + validKind + (itemId ? "/" + id(itemId) : "");
    return method === "DELETE"
      ? businessRequest(z.null(), path, method)
      : businessRequest(z.object({ id: z.uuid() }), path, method, input);
  });
}
export async function getRecipientSources(contacts: string[], lists: string[]) {
  return result(() =>
    businessRequest(z.array(contact), "recipients/sources", "POST", { contacts, lists }),
  );
}
export async function getCampaignWorkbook(campaignId: string) {
  return result(() => businessRequest(workbook, "campaigns/" + id(campaignId) + "/recipients"));
}
export async function saveCampaignWorkbook(
  campaignId: string,
  revision: number,
  rows: RecipientRow[],
  mappings: Record<string, string>,
) {
  return result(() =>
    businessRequest(
      workbook.pick({ rows: true, revision: true }),
      "campaigns/" + id(campaignId) + "/recipients",
      "PUT",
      { revision, rows, mappings },
    ),
  );
}
export async function previewCampaignRecipient(campaignId: string, recipientId: string) {
  return result(() =>
    businessRequest(preview, "campaigns/" + id(campaignId) + "/recipient-preview", "POST", {
      recipientId,
    }),
  );
}
