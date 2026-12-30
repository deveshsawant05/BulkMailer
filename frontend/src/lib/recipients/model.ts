import { z } from "zod";

const values = z.record(z.string(), z.string());
export const recipientRow = z.object({
  id: z.uuid().optional(),
  email: z.string(),
  values,
  included: z.boolean(),
});
export const contact = recipientRow.omit({ id: true, included: true }).extend({
  id: z.uuid(),
  tags: z.array(z.uuid()),
  lists: z.array(z.uuid()),
});
const named = z.object({ id: z.uuid(), name: z.string() });
export const catalog = z.object({
  fields: z.array(named.extend({ key: z.string() })),
  tags: z.array(named),
  lists: z.array(named),
});
export const variable = z.object({
  key: z.string(),
  required: z.boolean(),
  fallback: z.string().nullable(),
});
export const workbook = z.object({
  rows: z.array(recipientRow),
  revision: z.number(),
  mappings: values,
  variables: z.array(variable),
  editable: z.boolean(),
});
export const contactPage = z.object({ rows: z.array(contact), next: z.string().nullable() });
export const delimited = z.object({
  rows: z.array(z.array(z.string())),
  width: z.number(),
  suggestsHeader: z.boolean(),
});
const sender = z.object({
  email: z.string(),
  displayName: z.string().nullable(),
  status: z.string(),
});
export const campaignReview = z.object({
  evidence: z.string(),
  senderId: z.uuid().nullable().optional(),
  deliveryMode: z.enum(["disabled", "synthetic", "controlled"]).optional(),
  approval: z
    .object({
      to: z.string(),
      cc: z.array(z.string()),
      bcc: z.array(z.string()),
      subject: z.string(),
    })
    .optional(),
  campaign: z.object({ name: z.string(), template: z.string().nullable() }),
  sender: sender.nullable(),
  counts: z.object({
    included: z.number(),
    excluded: z.number(),
    messages: z.number(),
    to: z.number(),
    cc: z.number(),
    bcc: z.number(),
    envelope: z.number(),
    personalized: z.number(),
  }),
  errorCount: z.number(),
  issues: z.array(
    z.object({
      field: z.string(),
      message: z.string(),
      recipientId: z.uuid().optional(),
      rowNumber: z.number().int().positive().optional(),
    }),
  ),
  warnings: z.array(z.string()),
  maxEncodedBytes: z.number(),
});
export type CampaignReview = z.infer<typeof campaignReview>;

export const preview = z.object({
  sender: sender.nullable().optional(),
  attachments: z
    .array(
      z.object({ id: z.uuid(), filename: z.string(), common: z.boolean(), available: z.boolean() }),
    )
    .optional(),
  estimatedBytes: z.number().nullable().optional(),
  to: z.string().optional(),
  cc: z.array(z.string()).optional(),
  bcc: z.array(z.string()).optional(),
  output: z.object({ subject: z.string(), html: z.string() }).nullable(),
  missing: z.array(z.string()),
  issues: z.array(z.string()),
});

export type RecipientRow = z.infer<typeof recipientRow>;
export type Contact = z.infer<typeof contact>;
export type Catalog = z.infer<typeof catalog>;
export type Variable = z.infer<typeof variable>;
export type Workbook = z.infer<typeof workbook>;
export type Delimited = z.infer<typeof delimited>;
export type Preview = z.infer<typeof preview>;
export type ContactFilter = {
  search?: string;
  tag?: string;
  list?: string;
  sort?: "asc" | "desc";
  after?: string;
};

export const maxBatchRows = 1000;
export const maxCampaignRows = 5000;
export const maxCampaignSaveBytes = 960 * 1024;
export const maxCellLength = 4096;
export const normalizedEmail = (email: string) => email.trim().toLowerCase();
export const validEmail = (email: string) =>
  z.email().max(254).safeParse(normalizedEmail(email)).success;

const reserved = new Set([
  "email",
  "recipient_email",
  "to",
  "cc",
  "bcc",
  "attachment_file_names",
  "id",
  "user_id",
  "campaign_id",
  "row_index",
  "included",
  "variables",
  "constructor",
  "prototype",
  "tostring",
  "valueof",
  "hasownproperty",
]);
export const validKey = (key: string) =>
  /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(key) && !reserved.has(key.toLowerCase());

export function contactParams(filter: ContactFilter) {
  return new URLSearchParams(
    Object.entries(filter).filter((entry): entry is [string, string] => Boolean(entry[1])),
  );
}

export function sourceValue(row: RecipientRow, key: string) {
  if (key === "email") return row.email;
  return Object.hasOwn(row.values, key) ? row.values[key]! : "";
}

export function copyAddresses(value: string | undefined) {
  return value?.trim() ? value.split(";").map(normalizedEmail) : [];
}

function copyIssues(row: RecipientRow) {
  const cc = copyAddresses(row.values.cc);
  const bcc = copyAddresses(row.values.bcc);
  const addresses = [normalizedEmail(row.email), ...cc, ...bcc];
  if (cc.length > 5 || bcc.length > 5) return "Maximum five addresses per CC or BCC cell";
  if (/[\r\n]/.test(row.email + (row.values.cc ?? "") + (row.values.bcc ?? "")))
    return "Use semicolons to separate addresses";
  if ([...cc, ...bcc].some((address) => !validEmail(address))) return "Invalid CC or BCC address";
  if (new Set(addresses).size !== addresses.length) return "Repeated address within this message";
  return "";
}

export function rowIssues(
  rows: RecipientRow[],
  variables: Variable[],
  mappings: Record<string, string>,
  campaign = false,
) {
  const counts = new Map<string, number>();
  for (const row of rows) {
    if (campaign || !row.included) continue;
    const email = normalizedEmail(row.email);
    counts.set(email, (counts.get(email) ?? 0) + 1);
  }
  return rows.map((row) => ({
    invalid: !validEmail(row.email),
    copies: campaign ? copyIssues(row) : "",
    duplicate: (counts.get(normalizedEmail(row.email)) ?? 0) > (row.included ? 1 : 0),
    missing: variables
      .filter(({ key, required, fallback }) => {
        if (!required || fallback?.trim()) return false;
        const source = Object.hasOwn(mappings, key) ? mappings[key]! : key;
        if (campaign && (source === "cc" || source === "bcc")) return true;
        return !sourceValue(row, source).trim();
      })
      .map(({ key }) => key),
  }));
}
