import { createHash } from "node:crypto";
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
  maxCampaignBatchBytes,
  maxCampaignRows,
  campaignRow,
} from "./recipient-input.ts";
import { campaignFiles, campaignAttachmentMappings } from "./campaign-attachments.ts";
import {
  indexPersonalizedAttachments,
  resolveAttachmentNames,
  summarizeRecipientAttachments,
} from "./attachment-mapping.ts";
import type { OwnerRoute } from "./routes.ts";
import { acceptanceSubject, type LiveApproval } from "../delivery/live-approval.ts";

const uuid = z.uuid();
const input = z.strictObject({
  revision: z.number().int().nonnegative(),
  rows: z.array(campaignRow).max(maxCampaignRows),
  mappings,
});
const storedRow = z.object({
  id: uuid,
  personalized_replacements: z.number().int(),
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
  name: z.string(),
  source_template_name: z.string().nullable(),
  gmail_connection_id: uuid.nullable(),
  sender_display_name: z.string().nullable(),
  common_replacements: z.number().int(),
  subject_template: z.string(),
  body_template: z.string(),
  variable_definitions: z.array(definition),
  recipient_mappings: z.record(z.string(), z.string()),
  recipient_revision: z.number(),
  settings_revision: z.number(),
  status: z.string(),
});

export function isActiveCommonFile(file: { common: boolean; state: string }, status: string) {
  // Draft files retain deletion metadata for cleanup and existing personalized mappings.
  return file.common && !(status === "DRAFT" && ["deleting", "expired"].includes(file.state));
}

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
  return rows.map((item) => {
    if (!item.included || !item.email.trim()) return item;
    const address = emailAddress.safeParse(item.email);
    if (!address.success) throw new ApiError("INVALID_RECIPIENT");
    return { ...item, email: address.data };
  });
}

const additionalAddressLimit = 5;

export function messageAddresses(email: string, cc: string, bcc: string) {
  const split = (value: string) =>
    value.trim() ? value.split(";").map((address) => address.trim().toLowerCase()) : [];
  const copies = { cc: split(cc), bcc: split(bcc) };
  const addresses = [email, ...copies.cc, ...copies.bcc];
  const issues: string[] = [];
  if (copies.cc.length > additionalAddressLimit || copies.bcc.length > additionalAddressLimit)
    issues.push("Use at most five addresses in each CC and BCC cell.");
  if (
    /[\r\n]/.test(email + cc + bcc) ||
    addresses.some((address) => !emailAddress.safeParse(address).success)
  )
    issues.push("Check the To, CC and BCC addresses.");
  if (new Set(addresses.map((address) => address.trim().toLowerCase())).size !== addresses.length)
    issues.push("Use each address only once per message.");
  return { ...copies, issues };
}

const workbookColumns = `id, recipient_email as email, included, personalized_replacements,
  (variables - 'cc' - 'bcc') || jsonb_strip_nulls(jsonb_build_object(
    'cc', nullif(array_to_string(cc, '; '), ''),
    'bcc', nullif(array_to_string(bcc, '; '), ''))) as values`;

export async function loadCampaign(query: Query, owner: string, id: string, lock = false) {
  const result = await query(
    `select name,source_template_name,gmail_connection_id,sender_display_name,common_replacements,subject_template,body_template,variable_definitions,recipient_mappings,recipient_revision,settings_revision,status
    from public.campaigns where user_id=$1 and id=$2 ${lock ? "for update" : "for share"}`,
    [owner, id],
  );
  return snapshot.parse(requireRow(result.rows));
}

export async function loadRows(query: Query, id: string, recipient?: string) {
  const { rows } = await query(
    `select ${workbookColumns}
     from public.campaign_recipients where campaign_id=$1 and ($2::uuid is null or id=$2)
     order by row_index limit 10001`,
    [id, recipient ?? null],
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
        : source !== "cc" && source !== "bcc" && Object.hasOwn(recipient.values, source)
          ? recipient.values[source]
          : undefined;
    const resolved = value?.trim() ? value : fallback;
    if (resolved?.trim()) values[key] = resolved;
    else if (required) missing.push(key);
    else values[key] = "";
  }
  const { issues } = messageAddresses(
    recipient.email,
    recipient.values.cc ?? "",
    recipient.values.bcc ?? "",
  );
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

async function suppressedAddresses(query: Query, owner: string, addresses: string[]) {
  const { rows } = await query(
    "select email from public.recipient_suppressions where user_id=$1 and email=any($2::text[])",
    [owner, [...new Set(addresses)]],
  );
  return new Set(
    z
      .array(z.object({ email: z.string() }))
      .parse(rows)
      .map(({ email }) => email),
  );
}

const senderSchema = z.object({
  email: z.string(),
  displayName: z.string().nullable(),
  status: z.string(),
});

export async function campaignSender(
  query: Query,
  owner: string,
  id: string | null,
  displayName: string | null,
) {
  if (!id) return null;
  const { rows } = await query(
    `select gmail_email as email, display_name as "displayName",
       case when disconnected_at is not null then 'disconnected' else authorization_status end as status
     from public.gmail_connections where user_id=$1 and id=$2`,
    [owner, id],
  );
  if (!rows.length) return null;
  const sender = senderSchema.parse(rows[0]);
  return { ...sender, displayName: displayName ?? sender.displayName };
}

export function envelope(row: z.infer<typeof storedRow>) {
  return {
    to: row.email.trim().toLowerCase(),
    ...messageAddresses(row.email, row.values.cc ?? "", row.values.bcc ?? ""),
  };
}

function encodedMessageBytes(
  output: { html: string; subject: string } | null,
  attachmentBytes: number,
  addresses: ReturnType<typeof envelope>,
) {
  if (!output) return null;
  const base64 = 4 * Math.ceil(Buffer.byteLength(output.html) / 3);
  const addressBytes = Buffer.byteLength(
    [addresses.to, ...addresses.cc, ...addresses.bcc].join(", "),
  );
  return (
    base64 +
    2 * Math.ceil(base64 / 76) +
    Buffer.byteLength(output.subject) * 4 +
    addressBytes +
    attachmentBytes +
    2048
  );
}

function recipientSuppression(addresses: ReturnType<typeof envelope>, blocked: Set<string>) {
  return (
    [
      ["To", [addresses.to]],
      ["CC", addresses.cc],
      ["BCC", addresses.bcc],
    ] as const
  ).flatMap(([field, list]) =>
    list.some((address) => blocked.has(address))
      ? [
          {
            field,
            message: `Correct or exclude this row because ${field} contains a suppressed address.`,
          },
        ]
      : [],
  );
}

export async function reviewCampaign(query: Query, owner: string, id: string) {
  const campaign = await loadCampaign(query, owner, id);
  const rows = await loadRows(query, id);
  const sender = await campaignSender(
    query,
    owner,
    campaign.gmail_connection_id,
    campaign.sender_display_name,
  );
  const files = await campaignFiles(query, id);
  const index = indexPersonalizedAttachments(files);
  const mapped = new Map((await campaignAttachmentMappings(query, id)).map((row) => [row.id, row]));
  const availableFiles = new Set(files.filter((file) => file.available).map(({ id }) => id));
  const all = rows.filter((row) => row.included).map((row) => ({ row, addresses: envelope(row) }));
  const blocked = await suppressedAddresses(
    query,
    owner,
    all.flatMap(({ addresses }) => [addresses.to, ...addresses.cc, ...addresses.bcc]),
  );
  const positions = new Map(rows.map(({ id }, index) => [id, index + 1]));
  const issues: { field: string; message: string; recipientId?: string; rowNumber?: number }[] = [];
  let errorCount = 0;
  const issue = (field: string, message: string, recipientId?: string) => {
    errorCount++;
    if (issues.length < 500)
      issues.push({
        field,
        message,
        recipientId,
        rowNumber: recipientId ? positions.get(recipientId) : undefined,
      });
  };

  if (!campaign.name.trim()) issue("details", "Enter a campaign name.");
  if (!campaign.subject_template.trim()) issue("template", "Provide a subject.");
  if (!campaign.body_template.trim()) issue("template", "Provide a message body.");
  if (!sender || sender.status !== "connected") issue("sender", "Select a verified Gmail sender.");
  if (!all.length) issue("recipients", "Include at least one recipient row.");
  if (rows.length > maxCampaignRows)
    issue("recipients", "Reduce the workbook to the development row limit.");
  if (files.filter((file) => file.common && file.available).length < campaign.common_replacements)
    issue("attachments", "Replace the common files from the source campaign.");
  if (files.some((file) => isActiveCommonFile(file, campaign.status) && !file.available))
    issue("attachments", "Replace unavailable common attachments.");

  const counts = {
    included: all.length,
    excluded: rows.length - all.length,
    messages: all.length,
    to: all.length,
    cc: 0,
    bcc: 0,
    envelope: 0,
    personalized: 0,
  };
  let maxEncodedBytes = 0;
  const warnings: string[] = [];
  for (const { row, addresses } of all) {
    counts.cc += addresses.cc.length;
    counts.bcc += addresses.bcc.length;
    for (const item of recipientSuppression(addresses, blocked))
      issue(item.field, item.message, row.id);
    const rendered = personalizeRecipient(campaign, row);
    for (const key of rendered.missing) issue(key, "Provide a personalization value.", row.id);
    for (const message of rendered.issues) issue("message", message, row.id);
    if (rendered.output && !rendered.missing.length && !rendered.issues.length)
      counts.personalized++;
    const mapping = mapped.get(row.id);
    const ids = new Set(mapping?.ids);
    if ([...ids].filter((file) => availableFiles.has(file)).length < row.personalized_replacements)
      issue(
        "attachments",
        "Replace this recipient's personalized files from the source campaign.",
        row.id,
      );
    if (mapping?.ids.some((file) => !availableFiles.has(file)))
      issue("attachments", "Replace unavailable personalized attachments.", row.id);
    if (mapping?.names.trim() && !ids.size) {
      const suggestions = resolveAttachmentNames(mapping.names, index);
      for (const match of suggestions.issues)
        issue("attachments", `Requested attachment is ${match.status}.`, row.id);
      if (suggestions.ids.length)
        issue("attachments", "Confirm the personalized attachment mapping.", row.id);
    }
    const estimate = encodedMessageBytes(
      rendered.output,
      summarizeRecipientAttachments(files, ids).encodedBodyBytes,
      addresses,
    );
    if (estimate !== null) {
      maxEncodedBytes = Math.max(maxEncodedBytes, estimate);
      if (estimate >= 36_700_160) issue("size", "Reduce the estimated message size.", row.id);
    }
  }
  counts.envelope = counts.to + counts.cc + counts.bcc;
  if (counts.cc || counts.bcc)
    warnings.push(
      "CC and BCC recipients receive the primary recipient�s personalized content and files.",
    );
  const evidence = createHash("sha256")
    .update(
      JSON.stringify([
        campaign,
        rows,
        files,
        [...mapped].sort(([left], [right]) => left.localeCompare(right)),
        [...blocked].sort(),
        sender,
      ]),
    )
    .digest("hex");
  return {
    evidence,
    campaign: { name: campaign.name, template: campaign.source_template_name },
    sender,
    senderId: campaign.gmail_connection_id,
    counts,
    errorCount,
    issues,
    warnings,
    maxEncodedBytes,
  };
}

export function campaignRecipientRoutes(
  router: Router,
  route: OwnerRoute,
  parsePayload: RequestHandler,
  deliveryEnabled = false,
  live?: LiveApproval,
) {
  router.get(
    "/campaigns/:id/validation",
    route(async (query, owner, request) => {
      const id = checked(uuid, request.params.id);
      const approval =
        deliveryEnabled && live?.campaignId === id
          ? { to: live.to, cc: live.cc, bcc: live.bcc, subject: acceptanceSubject }
          : undefined;
      return {
        ...(await reviewCampaign(query, owner, id)),
        deliveryMode: !deliveryEnabled ? "disabled" : approval ? "controlled" : "synthetic",
        approval,
      };
    }),
  );

  router.post(
    "/campaigns/:id/prepared",
    parseJsonBody,
    route(async (query, owner, request) => {
      const id = checked(uuid, request.params.id);
      const payload = checked(
        z.strictObject({
          evidence: z.string().regex(/^[a-f0-9]{64}$/),
          acknowledged: z.boolean(),
        }),
        request.body,
      );
      const campaign = await loadCampaign(query, owner, id, true);
      if (campaign.status !== "DRAFT") throw new ApiError("NOT_FOUND");
      const review = await reviewCampaign(query, owner, id);
      if (review.evidence !== payload.evidence) throw new ApiError("REVIEW_STALE");
      if (review.errorCount || (review.warnings.length && !payload.acknowledged))
        throw new ApiError("VALIDATION_ERROR");
      return null;
    }),
  );

  router.get(
    "/campaigns/:id/recipients",
    route(async (query, owner, request) => {
      const id = checked(uuid, request.params.id);
      const campaign = await loadCampaign(query, owner, id);
      return {
        rows: (await loadRows(query, id)).map(
          ({ personalized_replacements: _required, ...row }) => row,
        ),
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
      if (Buffer.byteLength(JSON.stringify(payload)) > maxCampaignBatchBytes)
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
        const previous = rowId ? existing.get(rowId)?.values : undefined;
        const { cc = previous?.cc ?? "", bcc = previous?.bcc ?? "", ...data } = values;
        const addresses = messageAddresses(email, cc, bcc);
        if (included && addresses.issues.length && (email.trim() || cc.trim() || bcc.trim()))
          throw new ApiError("INVALID_RECIPIENT");
        return {
          id: rowId ?? null,
          email,
          data,
          cc: addresses.cc,
          bcc: addresses.bcc,
          included,
          row_index: index,
        };
      });

      await query(
        "delete from public.campaign_recipients where campaign_id=$1 and not(id=any($2::uuid[]))",
        [id, [...retained]],
      );
      const serialized = JSON.stringify(indexed);
      const inputRows =
        "jsonb_to_recordset($2::jsonb) as input(id uuid,email text,data jsonb,cc text[],bcc text[],included boolean,row_index integer)";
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
      cc=input.cc,bcc=input.bcc,included=input.included,row_index=input.row_index from ${inputRows}
      where r.campaign_id=$1 and r.id=input.id`,
        [id, serialized],
      );
      await query(
        `insert into public.campaign_recipients(campaign_id,recipient_email,variables,cc,bcc,included,row_index)
      select $1,email,data,cc,bcc,included,row_index from ${inputRows} where id is null`,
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
      return {
        rows: (await loadRows(query, id)).map(
          ({ personalized_replacements: _required, ...row }) => row,
        ),
        revision: payload.revision + 1,
      };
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
        `select ${workbookColumns} from public.campaign_recipients where campaign_id=$1 and id=$2`,
        [id, recipientId],
      );
      const recipient = storedRow.parse(requireRow(rows));
      const personalized = personalizeRecipient(campaign, recipient);
      const addresses = envelope(recipient);
      const { to, cc, bcc } = addresses;
      const blocked = await suppressedAddresses(query, owner, [to, ...cc, ...bcc]);
      personalized.issues.push(
        ...recipientSuppression(addresses, blocked).map(({ message }) => message),
      );
      const sender = await campaignSender(
        query,
        owner,
        campaign.gmail_connection_id,
        campaign.sender_display_name,
      );
      const files = await campaignFiles(query, id);
      const mapping = (await campaignAttachmentMappings(query, id, recipientId))[0];
      const ids = new Set(mapping?.ids);
      const attachments = files.filter(
        (file) => isActiveCommonFile(file, campaign.status) || ids.has(file.id),
      );
      for (const file of attachments)
        if (!file.available) personalized.issues.push("An assigned attachment is unavailable.");
      return {
        ...personalized,
        to,
        cc,
        bcc,
        sender,
        attachments: attachments.map(({ id, filename, common, available }) => ({
          id,
          filename,
          common,
          available,
        })),
        estimatedBytes: encodedMessageBytes(
          personalized.output,
          summarizeRecipientAttachments(files, ids).encodedBodyBytes,
          addresses,
        ),
      };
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
          "cc",
          "bcc",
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
