import { json, raw, Router, type Request, type RequestHandler } from "express";
import { z } from "zod";
import { ApiError, parseJsonBody } from "../../middleware/errors.ts";
import { requireVerifiedUser } from "../auth/require-user.ts";
import type { VerifyUser } from "../auth/verify-user.ts";
import { asOwner, type Database, type Query } from "./database.ts";
import { safeEmail, subject } from "./email-content.ts";
import {
  copyTemplateImages,
  maxImageBytes,
  uploadImage,
  type ImageStorage,
} from "./image-storage.ts";
import { lockContacts, selectContactSources, sourcesSchema } from "./contact-store.ts";
import { suppressionRoutes } from "./suppression-routes.ts";
import { contactRoutes } from "./contact-routes.ts";
import { campaignRecipientRoutes, legacyEmails } from "./campaign-recipients.ts";
import { templateRoutes } from "./template-routes.ts";
import {
  checkTransferSize,
  issueFileTransfer,
  readFileTransfer,
  registerTransferPreflight,
} from "./file-transfer.ts";
import { campaignAttachmentRoutes } from "./campaign-attachments.ts";
import type { LiveApproval } from "../delivery/live-approval.ts";
import {
  campaignDeliveryManagementRoutes,
  campaignDeliveryRoutes,
  type DeliveryEnvironment,
} from "../delivery/runtime.ts";
import type { AttachmentStorage } from "./attachment-storage.ts";

const text = z.string().max(1024 * 1024);
const name = z.string().trim().min(1).max(1024);
const uuid = z.uuid();
const campaignInput = z.strictObject({
  name,
  description: text.optional(),
  template_id: uuid.nullable().optional(),
  gmail_connection_id: uuid.nullable().optional(),
  subject_template: subject.optional(),
  body_template: text.optional(),
  recipients: z.array(z.string().trim().min(1).max(320)).max(10000).optional(),
});
const campaignCreate = campaignInput.extend({
  recipient_sources: sourcesSchema.optional(),
  draft_request_id: z.uuidv4().optional(),
});
const campaignColumns =
  "id, user_id, template_id, gmail_connection_id, name, description, subject_template, body_template, source_template_name, variable_definitions, preparation_step, settings_revision, sender_display_name, status, recipient_count, sent_count, failed_count, scheduled_at, started_at, finished_at, created_at, updated_at";
const campaignRead = `select ${campaignColumns
  .split(", ")
  .map((column) => `c.${column}`)
  .join(", ")}, case when coalesce(c.source_template_name,t.name) is not null
  then json_build_object('name',coalesce(c.source_template_name,t.name)) end as templates from public.campaigns c left join public.templates t on t.id = c.template_id`;
// Existing template HTML can exceed the generic endpoint parser limit.
const parsePayload = json({ limit: "2mb", strict: true, inflate: false });

function checked<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new ApiError("VALIDATION_ERROR");
  return result.data;
}

function first(rows: unknown[]) {
  if (!rows.length) throw new ApiError("NOT_FOUND");
  return rows[0];
}

function rowId(request: Request) {
  return checked(uuid, request.params.id);
}

function recentLimit(request: Request) {
  return checked(z.coerce.number().int().min(1).max(100), request.query.limit ?? 5);
}

export type OwnerRoute = (
  operation: (query: Query, userId: string, request: Request) => Promise<unknown>,
) => RequestHandler;

export function dataRoutes(
  database: Database,
  verifyUser: VerifyUser,
  imageStorage?: ImageStorage,
  attachmentStorage?: AttachmentStorage,
  deliveryEnabled = false,
  deliveryLive?: LiveApproval,
  deliveryEnvironment: DeliveryEnvironment = "development",
  fileTransferOrigin?: string,
  admitHeavyOperation?: () => () => void,
) {
  const router = Router();
  const route: OwnerRoute = (operation) => async (request, response) => {
    response.setHeader("Cache-Control", "no-store");
    const userId = await requireVerifiedUser(request, verifyUser);
    const data = await asOwner(database, userId, async (query) => {
      if (deliveryEnvironment === "deployed") {
        await query("select set_config('bulkmailer.delivery_environment', $1, true)", [
          deliveryEnvironment,
        ]);
      }
      return operation(query, userId, request);
    });
    response.json({ data });
  };

  campaignDeliveryManagementRoutes(router, route);
  if (deliveryEnabled) campaignDeliveryRoutes(router, route, deliveryLive);
  templateRoutes(router, route, parsePayload, imageStorage?.origin);
  contactRoutes(router, route, parsePayload);
  suppressionRoutes(router, route);
  campaignRecipientRoutes(router, route, parsePayload, deliveryEnabled, deliveryLive);
  campaignAttachmentRoutes(
    router,
    route,
    database,
    verifyUser,
    attachmentStorage,
    fileTransferOrigin,
    admitHeavyOperation,
  );

  const imageSize = z.strictObject({ size: z.number().int().min(1).max(maxImageBytes) });
  if (fileTransferOrigin) {
    router.post(
      "/template-images/grant",
      parseJsonBody,
      route(async (query, owner, request) => {
        if (!imageStorage) throw new ApiError("DEPENDENCY_UNAVAILABLE");
        return issueFileTransfer(query, owner, "image", checked(imageSize, request.body));
      }),
    );
  }
  registerTransferPreflight(router, "/template-images", fileTransferOrigin, "POST");
  let activeUploads = 0;
  router.post("/template-images", async (request, response, next) => {
    const grant = await readFileTransfer(database, request, response, fileTransferOrigin, "image");
    const owner = grant?.owner ?? (await requireVerifiedUser(request, verifyUser));
    if (grant) checkTransferSize(request, imageSize.parse(grant.payload).size, maxImageBytes);
    if (!imageStorage) throw new ApiError("DEPENDENCY_UNAVAILABLE");
    if (!request.is("application/octet-stream")) throw new ApiError("UNSUPPORTED_MEDIA_TYPE");
    if (activeUploads >= 3) throw new ApiError("DEPENDENCY_UNAVAILABLE");
    const release = admitHeavyOperation?.();
    activeUploads++;
    raw({ type: "application/octet-stream", limit: maxImageBytes, inflate: false })(
      request,
      response,
      (error?: unknown) => {
        if (error) {
          activeUploads--;
          release?.();
          return next(error);
        }
        uploadImage(database, imageStorage, owner, request.body, grant?.consume)
          .then((data) => response.set("Cache-Control", "no-store").json({ data }), next)
          .finally(() => {
            activeUploads--;
            release?.();
          });
      },
    );
  });

  router.get(
    "/gmail-senders",
    route(
      async (query, owner) =>
        (
          await query(
            `select id, gmail_email, display_name, private.delivery_mailbox_capacity(id) as capacity, case when disconnected_at is not null
       then 'disconnected' else authorization_status end as status
       from public.gmail_connections where user_id = $1 order by gmail_email, id`,
            [owner],
          )
        ).rows,
    ),
  );
  router.put(
    "/gmail-senders/:id",
    parseJsonBody,
    route(async (query, owner, request) => {
      const { displayName } = checked(
        z.strictObject({
          displayName: z
            .string()
            .trim()
            .max(100)
            .regex(/^[^\p{Cc}\p{Cf}]*$/u),
        }),
        request.body,
      );
      return first(
        (
          await query(
            `update public.gmail_connections set display_name = nullif($3, '')
       where user_id = $1 and id = $2 returning id`,
            [owner, rowId(request), displayName],
          )
        ).rows,
      );
    }),
  );

  router.get(
    "/gmail-connections",
    route(
      async (query, owner) =>
        (
          await query(
            "select id, gmail_email from public.gmail_connections where user_id = $1 and disconnected_at is null and authorization_status = 'connected' order by gmail_email, id",
            [owner],
          )
        ).rows,
    ),
  );
  router.get(
    "/campaigns",
    route(async (query, owner, request) => {
      const archived = checked(z.enum(["true", "false"]), request.query.archived ?? "false");
      return (
        await query(
          `${campaignRead} where c.user_id = $1
        and ((private.delivery_lifecycle(c.id)->>'archivedAt') is not null) = $2
        order by c.updated_at desc, c.id`,
          [owner, archived === "true"],
        )
      ).rows;
    }),
  );
  router.get(
    "/campaigns/:id",
    route(async (query, owner, request) => {
      const result = first(
        (await query(`${campaignRead} where c.user_id = $1 and c.id = $2`, [owner, rowId(request)]))
          .rows,
      );
      const value = z.object({ body_template: z.string() }).passthrough().parse(result);
      return { ...value, body_template: safeEmail(value.body_template) };
    }),
  );
  async function sourceTemplate(query: Query, owner: string, id: string) {
    first(
      (
        await query("select id from public.templates where id=$1 and user_id=$2 for share", [
          id,
          owner,
        ])
      ).rows,
    );
    const result = await query(
      `select name, subject_template, body_template,
      coalesce((select jsonb_agg(jsonb_build_object('key',v.variable_key,'fallback',v.fallback,'required',v.required)
        order by v.variable_key) from public.template_variables v where v.template_id=t.id),'[]'::jsonb) as variables
      from public.templates t where id=$1 and user_id=$2`,
      [id, owner],
    );
    return z
      .object({
        name: z.string(),
        subject_template: subject,
        body_template: z.string(),
        variables: z.array(z.unknown()),
      })
      .parse(first(result.rows));
  }
  async function saveSnapshot(
    query: Query,
    owner: string,
    campaign: string,
    sourceId: string,
    source: Awaited<ReturnType<typeof sourceTemplate>>,
  ) {
    const result = await query(
      `update public.campaigns set template_id=$3,subject_template=$4,body_template=$5,
      source_template_name=$6,variable_definitions=$7 where id=$1 and user_id=$2 and status='DRAFT'
      returning ${campaignColumns}`,
      [
        campaign,
        owner,
        sourceId,
        source.subject_template,
        safeEmail(source.body_template),
        source.name,
        JSON.stringify(source.variables),
      ],
    );
    const saved = first(result.rows);
    await copyTemplateImages(query, sourceId, "campaign_id", campaign);
    return saved;
  }

  router.post(
    "/campaigns",
    parsePayload,
    route(async (query, owner, request) => {
      const input = checked(campaignCreate, request.body);
      const requestId = input.draft_request_id?.toLowerCase();
      if (requestId) {
        await query("select pg_advisory_xact_lock(hashtextextended($1,13))", [
          owner + ":" + requestId,
        ]);
        const { rows } = await query(
          `select ${campaignColumns} from public.campaigns where user_id=$1 and draft_request_id=$2`,
          [owner, requestId],
        );
        if (rows.length) return rows[0];
      }
      if (input.recipient_sources) await lockContacts(query, owner);
      const selected = input.recipient_sources
        ? await selectContactSources(query, owner, input.recipient_sources)
        : [];
      const emails = legacyEmails([
        ...(input.recipients ?? []),
        ...selected.map(({ email }) => email),
      ]);
      const source = input.template_id
        ? await sourceTemplate(query, owner, input.template_id)
        : null;
      const hasCustomContent =
        input.subject_template !== undefined || input.body_template !== undefined;
      const { rows } = await query(
        `select ${campaignColumns} from public.create_campaign_draft($1,$2,$3,$4,$5,$6,$7)`,
        [
          input.name,
          input.description ?? "",
          input.template_id ?? null,
          input.gmail_connection_id ?? null,
          source?.subject_template ??
            (hasCustomContent ? checked(subject, input.subject_template) : ""),
          safeEmail(
            source?.body_template ??
              (hasCustomContent ? checked(text.min(1), input.body_template) : ""),
          ),
          emails,
        ],
      );
      const saved = first(rows);
      const campaignId = z.object({ id: uuid }).parse(saved).id;
      if (requestId)
        await query("update public.campaigns set draft_request_id=$3 where id=$1 and user_id=$2", [
          campaignId,
          owner,
          requestId,
        ]);
      if (selected.length)
        await query(
          `update public.campaign_recipients r set variables=input.data
        from jsonb_to_recordset($2::jsonb) as input(email text,data jsonb)
        where r.campaign_id=$1 and r.recipient_email=input.email`,
          [
            campaignId,
            JSON.stringify(selected.map(({ email, values }) => ({ email, data: values }))),
          ],
        );
      return source && input.template_id
        ? saveSnapshot(query, owner, campaignId, input.template_id, source)
        : saved;
    }),
  );
  router.post(
    "/campaigns/:id/duplicate",
    route(async (query, owner, request) => {
      const sourceId = rowId(request);
      first(
        (
          await query("select id from public.campaigns where user_id=$1 and id=$2 for share", [
            owner,
            sourceId,
          ])
        ).rows,
      );
      const { rows: lifecycle } = await query("select private.delivery_lifecycle($1) as state", [
        sourceId,
      ]);
      if (z.object({ state: z.unknown() }).parse(lifecycle[0]).state)
        throw new ApiError("DELIVERY_CONFLICT");
      const { rows } = await query(
        `insert into public.campaigns (
          user_id, name, description, template_id, gmail_connection_id, subject_template,
          body_template, recipient_count
        )
        select user_id, left(name, 1017) || ' (copy)', description, template_id, gmail_connection_id,
          subject_template, body_template,
          (select count(*)::int from public.campaign_recipients where campaign_id=$2 and included)
        from public.campaigns where user_id=$1 and id=$2
        returning id`,
        [owner, sourceId],
      );
      const { id } = z.object({ id: uuid }).parse(first(rows));
      await query(
        `insert into public.campaign_recipients
          (campaign_id, row_index, recipient_email, variables, included, cc, bcc, personalized_replacements)
        select $2, r.row_index, r.recipient_email, r.variables, r.included, r.cc, r.bcc,
          greatest(r.personalized_replacements, (
            select count(*)::int from public.campaign_recipient_attachments m
            where m.campaign_id=r.campaign_id and m.recipient_id=r.id
          ))
        from public.campaign_recipients r where r.campaign_id=$1 order by r.row_index`,
        [sourceId, id],
      );
      await query(
        `insert into public.image_references (image_id, campaign_id)
        select image_id, $2 from public.image_references where campaign_id=$1 order by image_id`,
        [sourceId, id],
      );
      return first(
        (
          await query(
            `update public.campaigns as draft
            set source_template_name=source.source_template_name,
              variable_definitions=source.variable_definitions, recipient_mappings=source.recipient_mappings,
              sender_display_name=source.sender_display_name,
              common_replacements=greatest(source.common_replacements, (
                select count(*)::int from public.campaign_attachments a
                where a.campaign_id=source.id and a.is_common
                  and (a.state='ready' or (a.state='expired' and source.status<>'DRAFT'))
              ))
            from public.campaigns as source
            where source.id=$1 and draft.id=$2 and draft.user_id=$3
            returning ${campaignColumns
              .split(", ")
              .map((column) => `draft.${column}`)
              .join(", ")}`,
            [sourceId, id, owner],
          )
        ).rows,
      );
    }),
  );
  router.put(
    "/campaigns/:id/template",
    parseJsonBody,
    route(async (query, owner, request) => {
      const { template_id } = checked(z.strictObject({ template_id: uuid }), request.body);
      return saveSnapshot(
        query,
        owner,
        rowId(request),
        template_id,
        await sourceTemplate(query, owner, template_id),
      );
    }),
  );
  router.patch(
    "/campaigns/:id/preparation",
    parsePayload,
    route(async (query, owner, request) => {
      const input = checked(
        z.strictObject({
          name,
          description: z.string().max(8192),
          sender: uuid.nullable(),
          displayName: z
            .string()
            .trim()
            .max(100)
            .regex(/^[^\p{Cc}\p{Cf}]*$/u),
          step: z.number().int().min(0).max(5),
          revision: z.number().int().min(0),
        }),
        request.body,
      );
      const id = rowId(request);
      const existing = z
        .object({ settings_revision: z.number() })
        .parse(
          first(
            (
              await query(
                "select settings_revision from public.campaigns where user_id=$1 and id=$2 and status='DRAFT' for update",
                [owner, id],
              )
            ).rows,
          ),
        );
      if (existing.settings_revision !== input.revision) throw new ApiError("DRAFT_STALE");
      if (input.sender)
        first(
          (
            await query("select id from public.gmail_connections where user_id=$1 and id=$2", [
              owner,
              input.sender,
            ])
          ).rows,
        );
      return first(
        (
          await query(
            `update public.campaigns set name=$3,description=$4,gmail_connection_id=$5,
         sender_display_name=nullif($6,''),preparation_step=$7,settings_revision=settings_revision+1
         where user_id=$1 and id=$2 returning settings_revision`,
            [owner, id, input.name, input.description, input.sender, input.displayName, input.step],
          )
        ).rows,
      );
    }),
  );
  router.put(
    "/campaigns/:id",
    parsePayload,
    route(async (query, owner, request) => {
      const input = checked(campaignInput, request.body);
      const id = rowId(request);
      const recipients = input.recipients && legacyEmails(input.recipients);
      const { rows } = await query(
        `update public.campaigns set name=$3,description=$4,
      gmail_connection_id=case when $5 then $6 else gmail_connection_id end,
      recipient_count=coalesce($7,recipient_count),
      settings_revision=settings_revision+1,
      recipient_revision=recipient_revision+case when $7::int is null then 0 else 1 end
      where user_id=$1 and id=$2 and status='DRAFT' and (
        $7::int is null or (recipient_mappings='{}'::jsonb and not exists (
          select 1 from public.campaign_recipients r where r.campaign_id=$2
          and (r.variables<>'{}'::jsonb or not r.included or cardinality(r.cc)>0 or cardinality(r.bcc)>0)
        ))
      ) returning ${campaignColumns}`,
        [
          owner,
          id,
          input.name,
          input.description ?? "",
          input.gmail_connection_id !== undefined,
          input.gmail_connection_id ?? null,
          recipients?.length ?? null,
        ],
      );
      const saved = first(rows);
      if (recipients) {
        await query("delete from public.campaign_recipients where campaign_id=$1", [id]);
        await query(
          `insert into public.campaign_recipients(campaign_id,row_index,recipient_email)
        select $1,position-1,email from unnest($2::text[]) with ordinality as r(email,position)`,
          [id, recipients],
        );
      }
      return saved;
    }),
  );
  router.delete(
    "/campaigns/:id",
    route(async (query, owner, request) => {
      try {
        const result = await query(
          "delete from public.campaigns where user_id = $1 and id = $2 and status = 'DRAFT' returning id",
          [owner, rowId(request)],
        );
        first(result.rows);
      } catch (error) {
        if (
          error instanceof Error &&
          "constraint" in error &&
          error.constraint === "guard_attachment_campaign_delete"
        ) {
          throw new ApiError("ATTACHMENT_CLEANUP_PENDING");
        }
        throw error;
      }
      return null;
    }),
  );
  router.get(
    "/dashboard/checklist",
    route(async (query, owner) =>
      first(
        (
          await query(
            `select
        exists(select 1 from public.user_preferences where user_id=$1 and checklist_dismissed_at is not null) as dismissed,
        exists(select 1 from public.templates where user_id=$1) as template,
        (exists(select 1 from public.contacts where user_id=$1)
         or exists(select 1 from public.campaigns where user_id=$1 and recipient_count>0)) as recipients,
        exists(select 1 from public.gmail_connections where user_id=$1
          and authorization_status='connected' and disconnected_at is null) as sender,
        exists(select 1 from public.campaigns where user_id=$1 and status='DRAFT' and recipient_count>0
          and btrim(subject_template)<>'' and btrim(body_template)<>'') as draft`,
            [owner],
          )
        ).rows,
      ),
    ),
  );
  router.post(
    "/dashboard/checklist/dismiss",
    route(async (query, owner) => {
      await query(
        `insert into public.user_preferences(user_id,checklist_dismissed_at) values ($1,now())
         on conflict (user_id) do update set checklist_dismissed_at=excluded.checklist_dismissed_at`,
        [owner],
      );
      return null;
    }),
  );
  router.get(
    "/dashboard/stats",
    route(async (query, owner) =>
      first(
        (
          await query(
            `select count(*)::int as "totalCampaigns",
       (count(*) filter (where status in ('PROCESSING', 'QUEUED')))::int as "activeCampaigns",
       (select count(*)::int from public.templates where user_id = $1) as "totalTemplates",
       coalesce(sum(recipient_count), 0)::int as "totalRecipients" from public.campaigns where user_id = $1`,
            [owner],
          )
        ).rows,
      ),
    ),
  );
  router.get(
    "/dashboard/campaigns",
    route(
      async (query, owner, request) =>
        (
          await query(
            `${campaignRead} where c.user_id = $1 order by c.updated_at desc, c.id limit $2`,
            [owner, recentLimit(request)],
          )
        ).rows,
    ),
  );
  router.get(
    "/dashboard/templates",
    route(
      async (query, owner, request) =>
        (
          await query(
            `select t.id, t.name, t.description, t.updated_at,
       (select count(*)::int from public.campaigns c where c.user_id = $1 and c.template_id = t.id) as usage_count
       from public.templates t where t.user_id = $1 order by t.updated_at desc, t.id limit $2`,
            [owner, recentLimit(request)],
          )
        ).rows,
    ),
  );
  return router;
}
