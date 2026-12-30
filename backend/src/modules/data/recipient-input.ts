import { parse } from "csv-parse/sync";
import { z } from "zod";
import { ApiError } from "../../middleware/errors.ts";

export const maxRows = 1000;
export const maxCampaignRows = 5000;
export const maxColumns = 64;
export const maxCell = 4096;
export const maxContactBytes = 16 * 1024;
export const maxBatchBytes = 768 * 1024;
export const maxCampaignBatchBytes = 960 * 1024;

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
export const fieldKey = z
  .string()
  .regex(/^[A-Za-z][A-Za-z0-9_]{0,63}$/)
  .refine((key) => !reserved.has(key.toLowerCase()));
const isCellControl = (character: string) =>
  /\p{Cc}/u.test(character) && !["\t", "\r", "\n"].includes(character);
export const cell = z
  .string()
  .max(maxCell)
  .refine(
    (value) =>
      value.isWellFormed() &&
      ![...value.matchAll(/\p{Cc}/gu)].some(([character]) => isCellControl(character)),
  );
export const emailCell = cell.max(320);
export const emailAddress = z.string().trim().toLowerCase().pipe(z.email().max(254));
export const fieldValues = z
  .record(fieldKey, cell)
  .refine(
    (values) =>
      Object.keys(values).length <= maxColumns &&
      Buffer.byteLength(JSON.stringify(values)) <= maxContactBytes,
  );
export const row = z.strictObject({
  id: z.uuid().optional(),
  email: emailCell,
  values: fieldValues,
  included: z.boolean(),
});
export const campaignRow = row.extend({
  values: z
    .record(z.union([fieldKey, z.enum(["attachment_file_names", "cc", "bcc"])]), cell)
    .refine(
      (values) =>
        Object.keys(values).filter((key) => key !== "cc" && key !== "bcc").length <= maxColumns &&
        Buffer.byteLength(JSON.stringify(values)) <= maxContactBytes,
    ),
});
export const mappings = z
  .record(z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,63}$/), z.union([fieldKey, z.literal("email")]))
  .refine((values) => Object.keys(values).length <= maxColumns);

export function checked<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new ApiError("VALIDATION_ERROR");
  return result.data;
}

export function readDelimited(text: string, delimiter: "," | "\t", rowLimit = maxRows) {
  if (Buffer.byteLength(text) > 512 * 1024) throw new ApiError("PAYLOAD_TOO_LARGE");
  let count = 0;
  let width = 0;
  try {
    const rows = parse(text, {
      bom: true,
      delimiter,
      record_delimiter: ["\r\n", "\n", "\r"],
      relax_column_count: true,
      max_record_size: maxColumns * maxCell,
      on_record(value: unknown) {
        const record = value as string[];
        if (record.every((value) => !value.trim())) return null;
        if (++count > rowLimit + 1 || record.length > maxColumns)
          throw new ApiError("PAYLOAD_TOO_LARGE");
        if (record.some((value) => !cell.safeParse(value).success))
          throw new ApiError("INVALID_RECIPIENT_FILE");
        width = Math.max(width, record.length);
        return record;
      },
    });
    if (!rows.length) throw new ApiError("INVALID_RECIPIENT_FILE");
    const emailHeaders = rows[0]!.filter((value) =>
      /^(email|e-mail|email address)$/i.test(value.trim()),
    );
    return { rows, width, suggestsHeader: emailHeaders.length === 1 };
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError("INVALID_RECIPIENT_FILE");
  }
}

export function csv(rows: string[][]) {
  const escape = (value: string) => {
    const safe = /^[\s\p{Cf}]*[=+@-]|^[\t\r\n]/u.test(value) ? "'" + value : value;
    return '"' + safe.replaceAll('"', '""') + '"';
  };
  return "\uFEFF" + rows.map((record) => record.map(escape).join(",")).join("\r\n") + "\r\n";
}
