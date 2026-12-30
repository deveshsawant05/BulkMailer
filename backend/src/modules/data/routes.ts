import { json, Router, type Request, type RequestHandler } from "express";
import { z } from "zod";
import { ApiError, parseJsonBody } from "../../middleware/errors.ts";
import { requireVerifiedUser } from "../auth/require-user.ts";
import type { VerifyUser } from "../auth/verify-user.ts";
import { asOwner, type Database, type Query } from "./database.ts";

const text = z.string().max(1024 * 1024);
const name = z.string().trim().min(1).max(1024);
const uuid = z.uuid();
const templateInput = z.strictObject({
  name,
  description: text.optional(),
  subject_template: text.trim().min(1),
  body_template: text.min(1),
});
const campaignInput = z.strictObject({
  name,
  description: text.optional(),
  template_id: uuid.nullable().optional(),
  gmail_connection_id: uuid.nullable().optional(),
  subject_template: text.min(1),
  body_template: text.optional(),
  recipients: z.array(z.string().trim().min(1).max(320)).max(10000).optional(),
});
const templateColumns =
  "id, user_id, name, description, subject_template, body_template, created_at, updated_at";
const campaignColumns =
  "id, user_id, template_id, gmail_connection_id, name, description, subject_template, body_template, status, recipient_count, sent_count, failed_count, scheduled_at, started_at, finished_at, created_at, updated_at";
const campaignRead = `select ${campaignColumns
  .split(", ")
  .map((column) => `c.${column}`)
  .join(", ")}, case when t.id is not null then json_build_object('name', t.name)
  end as templates from public.campaigns c left join public.templates t on t.id = c.template_id`;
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

export function dataRoutes(database: Database, verifyUser: VerifyUser) {
  const router = Router();
  const route =
    (
      operation: (query: Query, userId: string, request: Request) => Promise<unknown>,
    ): RequestHandler =>
    async (request, response) => {
      response.setHeader("Cache-Control", "no-store");
      const userId = await requireVerifiedUser(request, verifyUser);
      const data = await asOwner(database, userId, (query) => operation(query, userId, request));
      response.json({ data });
    };

  router.get(
    "/templates",
    route(
      async (query, owner) =>
        (
          await query(
            `select ${templateColumns} from public.templates where user_id = $1 order by updated_at desc, id`,
            [owner],
          )
        ).rows,
    ),
  );
  router.get(
    "/templates/:id",
    route(async (query, owner, request) =>
      first(
        (
          await query(
            `select ${templateColumns} from public.templates where user_id = $1 and id = $2`,
            [owner, rowId(request)],
          )
        ).rows,
      ),
    ),
  );
  router.post(
    "/templates",
    parsePayload,
    route(async (query, owner, request) => {
      const input = checked(templateInput, request.body);
      const { rows } = await query(
        `insert into public.templates (user_id, name, description, subject_template, body_template)
       values ($1, $2, $3, $4, $5) returning ${templateColumns}`,
        [owner, input.name, input.description ?? "", input.subject_template, input.body_template],
      );
      return first(rows);
    }),
  );
  router.put(
    "/templates/:id",
    parsePayload,
    route(async (query, owner, request) => {
      const input = checked(templateInput, request.body);
      const { rows } = await query(
        `update public.templates set name = $3, description = $4, subject_template = $5,
       body_template = $6 where user_id = $1 and id = $2 returning ${templateColumns}`,
        [
          owner,
          rowId(request),
          input.name,
          input.description ?? "",
          input.subject_template,
          input.body_template,
        ],
      );
      return first(rows);
    }),
  );
  router.delete(
    "/templates/:id",
    route(async (query, owner, request) => {
      await query("delete from public.templates where user_id = $1 and id = $2", [
        owner,
        rowId(request),
      ]);
      return null;
    }),
  );

  router.get(
    "/gmail-senders",
    route(
      async (query, owner) =>
        (
          await query(
            `select id, gmail_email, display_name, case when disconnected_at is not null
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
    route(
      async (query, owner) =>
        (
          await query(`${campaignRead} where c.user_id = $1 order by c.updated_at desc, c.id`, [
            owner,
          ])
        ).rows,
    ),
  );
  router.get(
    "/campaigns/:id",
    route(async (query, owner, request) =>
      first(
        (await query(`${campaignRead} where c.user_id = $1 and c.id = $2`, [owner, rowId(request)]))
          .rows,
      ),
    ),
  );
  router.post(
    "/campaigns",
    parsePayload,
    route(async (query, _owner, request) => {
      const input = checked(campaignInput, request.body);
      const { rows } = await query(
        `select ${campaignColumns} from public.create_campaign_draft($1, $2, $3, $4, $5, $6, $7)`,
        [
          input.name,
          input.description ?? "",
          input.template_id ?? null,
          input.gmail_connection_id ?? null,
          input.subject_template,
          checked(text.min(1), input.body_template),
          [...new Set(input.recipients ?? [])],
        ],
      );
      return first(rows);
    }),
  );
  router.put(
    "/campaigns/:id",
    parsePayload,
    route(async (query, owner, request) => {
      const input = checked(campaignInput, request.body);
      const id = rowId(request);
      const recipients = input.recipients && [...new Set(input.recipients)];
      const { rows } = await query(
        `update public.campaigns set name = $3, description = $4, template_id = $5,
       subject_template = $6, body_template = coalesce($7, body_template),
       gmail_connection_id = case when $8 then $9 else gmail_connection_id end,
       recipient_count = coalesce($10, recipient_count)
       where user_id = $1 and id = $2 and status = 'DRAFT' returning ${campaignColumns}`,
        [
          owner,
          id,
          input.name,
          input.description ?? "",
          input.template_id ?? null,
          input.subject_template,
          input.body_template ?? null,
          input.gmail_connection_id !== undefined,
          input.gmail_connection_id ?? null,
          recipients?.length ?? null,
        ],
      );
      const saved = first(rows);
      if (recipients) {
        await query("delete from public.campaign_recipients where campaign_id = $1", [id]);
        await query(
          `insert into public.campaign_recipients (campaign_id, row_index, recipient_email)
         select $1, position - 1, email from unnest($2::text[]) with ordinality as r(email, position)`,
          [id, recipients],
        );
      }
      return saved;
    }),
  );
  router.delete(
    "/campaigns/:id",
    route(async (query, owner, request) => {
      await query("delete from public.campaigns where user_id = $1 and id = $2", [
        owner,
        rowId(request),
      ]);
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
