import type { RequestHandler, Router } from "express";
import { z } from "zod";
import { ApiError, parseJsonBody } from "../../middleware/errors.ts";
import { requireRow } from "./contact-store.ts";
import type { Query } from "./database.ts";
import { renderExamples, variableKeys } from "./email-content.ts";
import {
  checked,
  csv,
  emailAddress,
  mappings,
  maxBatchBytes,
  maxRows,
  campaignRow,
} from "./recipient-input.ts";
import type { OwnerRoute } from "./routes.ts";

const uuid = z.uuid();
const input = z.strictObject({
  revision: z.number().int().nonnegative(),
  rows: z.array(campaignRow).max(maxRows),
  mappings,
});
const storedRow = z.object({
  id: uuid,
  email: z.string(),
  values: z.record(z.string(), z.string()),
  included: z.boolean(),
});
const definition = z.object({
  key: z.string(),
  required: z.boolean().default(true),
  fallback: z.string().nullable().default(null),
});
const snapshot = z.object({
  subject_template: z.string(),
  body_template: z.string(),
  variable_definitions: z.array(definition),
  recipient_mappings: z.record(z.string(), z.string()),
  recipient_revision: z.number(),
  status: z.string(),
});

export function legacyEmails(emails: string[]) {
  return [
    ...new Set(
      emails.map((email) => {
        const parsed = emailAddress.safeParse(email);
        if (!parsed.success) throw new ApiError("INVALID_RECIPIENT");
        return parsed.data;
      }),
    ),
  ];
}

export function validateRecipientRows(rows: z.infer<typeof campaignRow>[]) {
  const seen = new Set<string>();
  return rows.map((item) => {
    const address = emailAddress.safeParse(item.email);
    if (!item.included) return item;
    if (!address.success) throw new ApiError("INVALID_RECIPIENT");
    if (seen.has(address.data)) throw new ApiError("RECIPIENT_CONFLICT");
    seen.add(address.data);
    return { ...item, email: address.data };
  });
}

async function loadCampaign(query: Query, owner: string, id: string, lock = false) {
  const result = await query(
    `select subject_template,body_template,variable_definitions,recipient_mappings,recipient_revision,status
    from public.campaigns where user_id=$1 and id=$2 ${lock ? "for update" : "for share"}`,
    [owner, id],
  );
  return snapshot.parse(requireRow(result.rows));
}

async function loadRows(query: Query, id: string) {
  const { rows } = await query(
    `select id,recipient_email as email,variables as values,included
     from public.campaign_recipients where campaign_id=$1 order by row_index limit 10001`,
    [id],
  );
  return z.array(storedRow).parse(rows);
}

function definitions(campaign: z.infer<typeof snapshot>) {
  const configured = new Map(campaign.variable_definitions.map((item) => [item.key, item]));
  return [
    ...new Set([
      ...configured.keys(),
      ...variableKeys(campaign.subject_template, campaign.body_template),
    ]),
  ].map((key) => configured.get(key) ?? { key, required: true, fallback: null });
}

export function personalizeRecipient(
  campaign: z.infer<typeof snapshot>,
  recipient: z.infer<typeof storedRow>,
) {
  const missing: string[] = [];
  const values: Record<string, string> = Object.create(null);
  for (const { key, required, fallback } of definitions(campaign)) {
    const source = Object.hasOwn(campaign.recipient_mappings, key)
      ? campaign.recipient_mappings[key]!
      : key;
    const value =
      source === "email"
        ? recipient.email
        : Object.hasOwn(recipient.values, source)
          ? recipient.values[source]
          : undefined;
    const resolved = value?.trim() ? value : fallback;
    if (resolved?.trim()) values[key] = resolved;
    else if (required) missing.push(key);
    else values[key] = "";
  }
  const issues = [];
  if (!emailAddress.safeParse(recipient.email).success) issues.push("Invalid recipient email.");
  let invalidUrl = false;
  let output: { html: string; subject: string } | null = null;
  try {
    output = renderExamples(campaign.body_template, campaign.subject_template, values, () => {
      invalidUrl = true;
    });
  } catch (error) {
    if (!(error instanceof ApiError) || error.code !== "VALIDATION_ERROR") throw error;
    issues.push(
      "The personalized subject contains unsupported characters or exceeds its length limit.",
    );
  }
  if (invalidUrl) issues.push("At least one personalized link or image URL is invalid.");
  return { missing, issues, output };
}

export function campaignRecipientRoutes(
  router: Router,
  route: OwnerRoute,
  parsePayload: RequestHandler,
) {
  router.get(
    "/campaigns/:id/recipients",
    route(async (query, owner, request) => {
      const id = checked(uuid, request.params.id);
      const campaign = await loadCampaign(query, owner, id);
      return {
        rows: await loadRows(query, id),
        revision: campaign.recipient_revision,
        mappings: campaign.recipient_mappings,
        variables: definitions(campaign),
        editable: campaign.status === "DRAFT",
      };
    }),
  );

  router.put(
    "/campaigns/:id/recipients",
    parsePayload,
    route(async (query, owner, request) => {
      const id = checked(uuid, request.params.id);
      const payload = checked(input, request.body);
      if (Buffer.byteLength(JSON.stringify(payload)) > maxBatchBytes)
        throw new ApiError("PAYLOAD_TOO_LARGE");
      const campaign = await loadCampaign(query, owner, id, true);
      if (campaign.status !== "DRAFT") throw new ApiError("NOT_FOUND");
      if (campaign.recipient_revision !== payload.revision) throw new ApiError("RECIPIENT_STALE");
      const rows = validateRecipientRows(payload.rows);
      const existing = new Map((await loadRows(query, id)).map((item) => [item.id, item]));
      const retained = new Set<string>();
      const indexed = rows.map(({ id: rowId, email, values, included }, index) => {
        if (rowId) {
          if (!existing.has(rowId)) throw new ApiError("NOT_FOUND");
          if (retained.has(rowId)) throw new ApiError("VALIDATION_ERROR");
          retained.add(rowId);
        }
        return { id: rowId ?? null, email, data: values, included, row_index: index };
      });

      await query(
        "delete from public.campaign_recipients where campaign_id=$1 and not(id=any($2::uuid[]))",
        [id, [...retained]],
      );
      const serialized = JSON.stringify(indexed);
      const inputRows =
        "jsonb_to_recordset($2::jsonb) as input(id uuid,email text,data jsonb,included boolean,row_index integer)";
      const mappingChanges = rows.flatMap(({ id: rowId, values }) =>
        rowId &&
        (existing.get(rowId)?.values.attachment_file_names ?? "") !==
          (values.attachment_file_names ?? "")
          ? [rowId]
          : [],
      );
      if (mappingChanges.length)
        await query(
          "delete from public.campaign_recipient_attachments where campaign_id=$1 and recipient_id=any($2::uuid[])",
          [id, mappingChanges],
        );
      await query(
        `update public.campaign_recipients r set recipient_email=input.email, variables=input.data,
      included=input.included,row_index=input.row_index from ${inputRows}
      where r.campaign_id=$1 and r.id=input.id`,
        [id, serialized],
      );
      await query(
        `insert into public.campaign_recipients(campaign_id,recipient_email,variables,included,row_index)
      select $1,email,data,included,row_index from ${inputRows} where id is null`,
        [id, serialized],
      );
      await query(
        `update public.campaigns set recipient_count=$3,recipient_mappings=$4,
      recipient_revision=recipient_revision+1 where id=$1 and user_id=$2 and status='DRAFT'`,
        [
          id,
          owner,
          rows.filter(({ included }) => included).length,
          JSON.stringify(payload.mappings),
        ],
      );
      return { rows: await loadRows(query, id), revision: payload.revision + 1 };
    }),
  );

  router.post(
    "/campaigns/:id/recipient-preview",
    parseJsonBody,
    route(async (query, owner, request) => {
      const id = checked(uuid, request.params.id);
      const { recipientId } = checked(z.strictObject({ recipientId: uuid }), request.body);
      const campaign = await loadCampaign(query, owner, id);
      const { rows } = await query(
        "select id,recipient_email as email,variables as values,included from public.campaign_recipients where campaign_id=$1 and id=$2",
        [id, recipientId],
      );
      return personalizeRecipient(campaign, storedRow.parse(requireRow(rows)));
    }),
  );

  router.get(
    "/campaigns/:id/recipients/export",
    route(async (query, owner, request) => {
      const id = checked(uuid, request.params.id);
      const campaign = await loadCampaign(query, owner, id);
      const blank = checked(z.enum(["0", "1"]), request.query.blank ?? "0") === "1";
      const rows = blank ? [] : await loadRows(query, id);
      const keys = [
        ...new Set([
          "attachment_file_names",
          ...definitions(campaign)
            .map(({ key }) => key)
            .filter((key) => key !== "email"),
          ...rows.flatMap(({ values }) => Object.keys(values)),
        ]),
      ];
      return csv([
        ["email", ...keys, ...(blank ? [] : ["included"])],
        ...rows.map(({ email, values, included }) => [
          email,
          ...keys.map((key) => (Object.hasOwn(values, key) ? values[key]! : "")),
          String(included),
        ]),
      ]);
    }),
  );
}
