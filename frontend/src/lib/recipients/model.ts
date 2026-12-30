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
export const preview = z.object({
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

export function rowIssues(
  rows: RecipientRow[],
  variables: Variable[],
  mappings: Record<string, string>,
) {
  const counts = new Map<string, number>();
  for (const row of rows) {
    if (!row.included) continue;
    const email = normalizedEmail(row.email);
    counts.set(email, (counts.get(email) ?? 0) + 1);
  }
  return rows.map((row) => ({
    invalid: !validEmail(row.email),
    duplicate: (counts.get(normalizedEmail(row.email)) ?? 0) > (row.included ? 1 : 0),
    missing: variables
      .filter(
        ({ key, required, fallback }) =>
          required &&
          !fallback?.trim() &&
          !sourceValue(row, Object.hasOwn(mappings, key) ? mappings[key]! : key).trim(),
      )
      .map(({ key }) => key),
  }));
}
