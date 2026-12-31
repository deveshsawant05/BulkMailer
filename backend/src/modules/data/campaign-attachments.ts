import { randomUUID } from "node:crypto";
import { finished } from "node:stream/promises";
import { raw, type Router } from "express";
import { z } from "zod";
import { ApiError, parseJsonBody } from "../../middleware/errors.ts";
import { requireVerifiedUser } from "../auth/require-user.ts";
import type { VerifyUser } from "../auth/verify-user.ts";
import {
  attachmentMetadata,
  attachmentQuotaBytes,
  maxAttachmentBytes,
  validateAttachmentBytes,
} from "./attachment-input.ts";
import {
  indexPersonalizedAttachments,
  resolveAttachmentNames,
  summarizeRecipientAttachments,
} from "./attachment-mapping.ts";
import {
  checkTransferSize,
  issueFileTransfer,
  readFileTransfer,
  registerTransferPreflight,
} from "./file-transfer.ts";
import type { AttachmentStorage } from "./attachment-storage.ts";
import { requireRow } from "./contact-store.ts";
import { asOwner, type Database, type Query } from "./database.ts";
import { checked } from "./recipient-input.ts";
import type { OwnerRoute } from "./routes.ts";

const uuid = z.uuid();
const attachment = z.object({
  id: uuid,
  filename: z.string(),
  relativePath: z.string().nullable(),
  common: z.boolean(),
  state: z.string(),
  available: z.boolean(),
  sizeBytes: z.number(),
  mimeType: z.string().nullable(),
});
const uploadParser = raw({
  type: "application/octet-stream",
  limit: maxAttachmentBytes,
  inflate: false,
});

async function campaign(query: Query, owner: string, id: string, edit = false) {
  const { rows } = await query(
    `select status from public.campaigns where id=$1 and user_id=$2 ${edit ? "for update" : "for share"}`,
    [id, owner],
  );
  const { status } = z.object({ status: z.string() }).parse(requireRow(rows));
  if (edit && status !== "DRAFT") throw new ApiError("NOT_FOUND");
}

export async function campaignFiles(query: Query, id: string, file?: string) {
  const { rows } = await query(
    `select a.id,filename,relative_path as "relativePath",is_common as common,state,
      state='ready' and not (c.status in ('COMPLETED','FAILED') and c.finished_at is not null
      and c.finished_at + make_interval(days=>a.retention_days) <= now()) as available,
      coalesce(file_size_bytes,0)::float8 as "sizeBytes",mime_type as "mimeType"
     from public.campaign_attachments a join public.campaigns c on c.id=a.campaign_id
     where a.campaign_id=$1 and ($2::uuid is null or a.id=$2) order by a.created_at,a.id`,
    [id, file ?? null],
  );
  return z.array(attachment).parse(rows);
}

const rowAttachment = z.object({
  id: uuid,
  included: z.boolean(),
  names: z.string(),
  ids: z.array(uuid),
});

export async function campaignAttachmentMappings(query: Query, id: string, recipient?: string) {
  return z.array(rowAttachment).parse(
    (
      await query(
        `select r.id,r.included,coalesce(r.variables->>'attachment_file_names','') as names,
     array(select attachment_id from public.campaign_recipient_attachments m
     where m.campaign_id=r.campaign_id and m.recipient_id=r.id order by attachment_id) as ids
     from public.campaign_recipients r where r.campaign_id=$1 and ($2::uuid is null or r.id=$2)`,
        [id, recipient ?? null],
      )
    ).rows,
  );
}

export function campaignAttachmentRoutes(
  router: Router,
  route: OwnerRoute,
  database: Database,
  verifyUser: VerifyUser,
  storage?: AttachmentStorage,
  fileTransferOrigin?: string,
  admitHeavyOperation?: () => () => void,
) {
  const path = "/campaigns/:id/attachments";
  const content = path + "/:file/content";
  const uploadGrant = z.strictObject({
    size: z.number().int().min(1).max(maxAttachmentBytes),
    metadata: attachmentMetadata,
  });
  const downloadGrant = z.strictObject({ preview: z.boolean() });
  if (fileTransferOrigin) {
    router.post(
      path + "/grant",
      parseJsonBody,
      route(async (query, owner, request) => {
        if (!storage) throw new ApiError("DEPENDENCY_UNAVAILABLE");
        const id = checked(uuid, request.params.id);
        await campaign(query, owner, id, true);
        return issueFileTransfer(query, owner, "upload:" + id, checked(uploadGrant, request.body));
      }),
    );
    router.post(
      content + "/grant",
      parseJsonBody,
      route(async (query, owner, request) => {
        if (!storage) throw new ApiError("DEPENDENCY_UNAVAILABLE");
        const id = checked(uuid, request.params.id);
        const file = checked(uuid, request.params.file);
        await campaign(query, owner, id);
        const [match] = await campaignFiles(query, id, file);
        if (!match?.available) throw new ApiError("NOT_FOUND");
        return issueFileTransfer(
          query,
          owner,
          "download:" + id + ":" + file,
          checked(downloadGrant, request.body),
        );
      }),
    );
  }
  registerTransferPreflight(router, path, fileTransferOrigin, "POST");
  registerTransferPreflight(router, content, fileTransferOrigin, "GET");
  let active = 0;

  router.get(
    path,
    route(async (query, owner, request) => {
      const id = checked(uuid, request.params.id);
      await campaign(query, owner, id);
      const attachments = await campaignFiles(query, id);
      const index = indexPersonalizedAttachments(attachments);
      const rows = await campaignAttachmentMappings(query, id);
      const sharing = new Map<string, number>();
      for (const row of rows)
        if (row.included)
          for (const file of row.ids) {
            sharing.set(file, (sharing.get(file) ?? 0) + 1);
          }
      const available = new Set(
        attachments.filter((file) => file.available).map((file) => file.id),
      );
      const summaries = rows.map((row) => {
        const matches = resolveAttachmentNames(row.names, index);
        const summary = summarizeRecipientAttachments(attachments, new Set(row.ids));
        return {
          id: row.id,
          included: row.included,
          ids: row.ids,
          suggestions: matches.ids,
          issues: row.ids.length ? [] : matches.issues,
          unavailable: row.ids.filter((file) => !available.has(file)),
          ...summary,
          tooLarge: summary.encodedBodyBytes >= 36_700_160,
        };
      });
      return {
        files: attachments.map((file) => ({ ...file, assignments: sharing.get(file.id) ?? 0 })),
        rows: summaries,
        maxEncodedBytes: Math.max(
          0,
          ...summaries.filter((row) => row.included).map((row) => row.encodedBodyBytes),
        ),
      };
    }),
  );

  router.post(
    path + "/match",
    route(async (query, owner, request) => {
      const id = checked(uuid, request.params.id);
      await campaign(query, owner, id, true);
      const index = indexPersonalizedAttachments(await campaignFiles(query, id));
      const matches = (await campaignAttachmentMappings(query, id)).flatMap((row) => {
        if (!row.included || row.ids.length) return [];
        const result = resolveAttachmentNames(row.names, index);
        return result.issues.length || !result.ids.length
          ? []
          : [{ id: row.id, files: result.ids }];
      });
      await query(
        `insert into public.campaign_recipient_attachments(campaign_id,recipient_id,attachment_id)
      select $1,m.id,file::uuid from jsonb_to_recordset($2::jsonb) as m(id uuid,files jsonb)
      cross join lateral jsonb_array_elements_text(m.files) as file on conflict do nothing`,
        [id, JSON.stringify(matches)],
      );
      return { matched: matches.length };
    }),
  );

  router.put(
    path + "/recipients/:recipient",
    parseJsonBody,
    route(async (query, owner, request) => {
      const id = checked(uuid, request.params.id);
      const recipient = checked(uuid, request.params.recipient);
      const { ids, automatic } = checked(
        z.strictObject({
          ids: z.array(uuid).max(250).default([]),
          automatic: z.boolean().default(false),
        }),
        request.body,
      );
      await campaign(query, owner, id, true);
      const row = requireRow(
        (
          await query(
            "select coalesce(variables->>'attachment_file_names','') as names from public.campaign_recipients where campaign_id=$1 and id=$2",
            [id, recipient],
          )
        ).rows,
      );
      const attachments = await campaignFiles(query, id);
      const candidates = new Set(
        attachments.filter((file) => file.available && !file.common).map((file) => file.id),
      );
      const matches = automatic
        ? resolveAttachmentNames(
            z.object({ names: z.string() }).parse(row).names,
            indexPersonalizedAttachments(attachments),
          )
        : { ids, issues: [] };
      if (matches.issues.length || matches.ids.some((file) => !candidates.has(file))) {
        throw new ApiError("VALIDATION_ERROR");
      }
      await query(
        "delete from public.campaign_recipient_attachments where campaign_id=$1 and recipient_id=$2",
        [id, recipient],
      );
      await query(
        `insert into public.campaign_recipient_attachments(campaign_id,recipient_id,attachment_id)
      select $1,$2,file from unnest($3::uuid[]) as file on conflict do nothing`,
        [id, recipient, matches.ids],
      );
      return null;
    }),
  );

  router.post(path, async (request, response) => {
    const id = checked(uuid, request.params.id);
    const grant = await readFileTransfer(
      database,
      request,
      response,
      fileTransferOrigin,
      "upload:" + id,
    );
    const owner = grant?.owner ?? (await requireVerifiedUser(request, verifyUser));
    const direct = grant ? uploadGrant.parse(grant.payload) : undefined;
    if (direct) checkTransferSize(request, direct.size, maxAttachmentBytes);
    if (!storage || active >= 3) throw new ApiError("DEPENDENCY_UNAVAILABLE");
    if (!request.is("application/octet-stream")) throw new ApiError("UNSUPPORTED_MEDIA_TYPE");
    let metadata: z.infer<typeof attachmentMetadata>;
    try {
      metadata =
        direct?.metadata ??
        attachmentMetadata.parse(
          JSON.parse(decodeURIComponent(request.get("X-Attachment-Metadata") ?? "")),
        );
    } catch {
      throw new ApiError("VALIDATION_ERROR");
    }
    const release = admitHeavyOperation?.();
    active++;
    try {
      await new Promise<void>((resolve, reject) =>
        uploadParser(request, response, (error) => (error ? reject(error) : resolve())),
      );
      const bytes: unknown = request.body;
      if (!Buffer.isBuffer(bytes)) throw new ApiError("VALIDATION_ERROR");
      const mime = await validateAttachmentBytes(metadata.filename, bytes);
      const file = randomUUID();
      const key = "attachments/" + randomUUID();
      await asOwner(database, owner, async (query) => {
        await grant?.consume(query);
        await query("select pg_advisory_xact_lock(hashtextextended($1,8))", [owner]);
        await campaign(query, owner, id, true);
        const used = z.object({ bytes: z.number() }).parse(
          (
            await query(
              `select coalesce(sum(a.file_size_bytes),0)::float8 as bytes
           from public.campaign_attachments a join public.campaigns c on c.id=a.campaign_id
           where c.user_id=$1 and a.state in ('pending','ready','deleting')`,
              [owner],
            )
          ).rows[0],
        ).bytes;
        if (used + bytes.length > attachmentQuotaBytes) throw new ApiError("ATTACHMENT_QUOTA");
        await query(
          `insert into public.campaign_attachments
          (id,campaign_id,filename,relative_path,storage_path,mime_type,file_size_bytes,is_common,state,cleanup_after)
          values ($1,$2,$3,$4,$5,$6,$7,$8,'pending',now()+interval '1 hour')`,
          [
            file,
            id,
            metadata.filename,
            metadata.relativePath,
            key,
            mime,
            bytes.length,
            metadata.common,
          ],
        );
      });
      try {
        await storage.put(key, bytes, mime);
      } catch {
        throw new ApiError("DEPENDENCY_UNAVAILABLE");
      }
      await asOwner(database, owner, async (query) => {
        await campaign(query, owner, id, true);
        requireRow(
          (
            await query(
              `update public.campaign_attachments set state='ready',cleanup_after=null
          where campaign_id=$1 and id=$2 and state='pending' returning id`,
              [id, file],
            )
          ).rows,
        );
      });
      response
        .status(201)
        .set("Cache-Control", "no-store")
        .json({ data: { id: file } });
    } finally {
      active--;
      release?.();
    }
  });

  router.delete(
    path + "/:file",
    route(async (query, owner, request) => {
      const id = checked(uuid, request.params.id);
      const file = checked(uuid, request.params.file);
      await campaign(query, owner, id, true);
      requireRow(
        (
          await query(
            `update public.campaign_attachments set state='deleting',cleanup_after=now()
      where campaign_id=$1 and id=$2 and state='ready' returning id`,
            [id, file],
          )
        ).rows,
      );
      return null;
    }),
  );

  router.head(content, (_request, response) => {
    response.set("Allow", "GET").status(405).end();
  });
  router.get(content, async (request, response) => {
    const id = checked(uuid, request.params.id);
    const file = checked(uuid, request.params.file);
    const grant = await readFileTransfer(
      database,
      request,
      response,
      fileTransferOrigin,
      "download:" + id + ":" + file,
    );
    const owner = grant?.owner ?? (await requireVerifiedUser(request, verifyUser));
    if (grant && downloadGrant.parse(grant.payload).preview !== (request.query.preview === "1"))
      throw new ApiError("UNAUTHENTICATED");
    if (!storage) throw new ApiError("DEPENDENCY_UNAVAILABLE");
    if (active >= 3) throw new ApiError("DEPENDENCY_UNAVAILABLE");
    const release = admitHeavyOperation?.();
    active++;
    try {
      const metadata = await asOwner(database, owner, async (query) => {
        await grant?.consume(query);
        await campaign(query, owner, id);
        const [match] = await campaignFiles(query, id, file);
        if (!match) throw new ApiError("NOT_FOUND");
        if (!match.available) throw new ApiError("NOT_FOUND");
        const { rows } = await query(
          "select storage_path from public.campaign_attachments where campaign_id=$1 and id=$2",
          [id, file],
        );
        const { storage_path } = z.object({ storage_path: z.string() }).parse(requireRow(rows));
        return { ...match, storagePath: storage_path };
      });
      let bytes: Buffer;
      try {
        bytes = await storage.get(metadata.storagePath, metadata.sizeBytes);
      } catch {
        throw new ApiError("DEPENDENCY_UNAVAILABLE");
      }
      const preview =
        request.query.preview === "1" &&
        (metadata.mimeType === "image/png" || metadata.mimeType === "image/jpeg");
      response.set({
        "Cache-Control": "private, no-store",
        "Content-Type": preview ? metadata.mimeType! : "application/octet-stream",
        "Content-Security-Policy": "default-src 'none'; sandbox",
        "Referrer-Policy": "no-referrer",
      });
      if (!preview) response.attachment(metadata.filename).type("application/octet-stream");
      if (release) {
        const drained = finished(response, { cleanup: true }).catch(() => {});
        response.send(bytes);
        await drained;
      } else {
        response.send(bytes);
      }
    } finally {
      active--;
      release?.();
    }
  });
}
