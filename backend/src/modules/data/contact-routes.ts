import type { RequestHandler, Router } from "express";
import { z } from "zod";
import { ApiError, parseJsonBody } from "../../middleware/errors.ts";
import {
  assertContactFields,
  contactProjection,
  lockContacts,
  requireRow,
  selectContactSources,
  sourcesSchema,
  upsertContactValues,
} from "./contact-store.ts";
import {
  checked,
  csv,
  emailAddress,
  fieldKey,
  fieldValues,
  maxRows,
  readDelimited,
  maxCampaignRows,
  row,
} from "./recipient-input.ts";
import type { OwnerRoute } from "./routes.ts";

const uuid = z.uuid();
const label = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .regex(/^[^\p{Cc}\p{Cf}]+$/u);
const ids = z.array(uuid).max(maxRows);
const contactQuery = z.object({
  search: z.string().max(254).default(""),
  tag: uuid.optional(),
  list: uuid.optional(),
  sort: z.enum(["asc", "desc"]).default("asc"),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  after: z.string().max(254).optional(),
});
const taxonomies = {
  lists: { table: "recipient_lists", column: "name", schema: z.strictObject({ name: label }) },
  tags: { table: "contact_tags", column: "label", schema: z.strictObject({ name: label }) },
  fields: {
    table: "contact_fields",
    column: "label",
    schema: z.strictObject({ name: label, key: fieldKey }),
  },
} as const;

const filter = `c.user_id=$1 and strpos(c.email,lower($2))>0
  and ($3::uuid is null or exists (select 1 from public.contact_tag_members
    where user_id=$1 and contact_id=c.id and tag_id=$3))
  and ($4::uuid is null or exists (select 1 from public.recipient_list_members
    where user_id=$1 and contact_id=c.id and list_id=$4))`;

export function contactRoutes(router: Router, route: OwnerRoute, parsePayload: RequestHandler) {
  router.post(
    "/recipients/parse",
    parsePayload,
    route(async (_query, _owner, request) => {
      const input = checked(
        z.strictObject({
          text: z.string(),
          delimiter: z.enum([",", "\t"]),
          campaign: z.boolean().optional(),
        }),
        request.body,
      );
      return readDelimited(
        input.text,
        input.delimiter,
        input.campaign ? maxCampaignRows : undefined,
      );
    }),
  );

  router.get(
    "/contacts",
    route(async (query, owner, request) => {
      const { search, tag, list, sort, limit, after } = checked(contactQuery, request.query);
      const operator = sort === "asc" ? ">" : "<";
      const { rows } = await query(
        `${contactProjection} where ${filter}
      and ($5::text is null or c.email ${operator} $5)
      order by c.email ${sort} limit $6`,
        [owner, search, tag ?? null, list ?? null, after ?? null, limit + 1],
      );
      const page = rows.slice(0, limit);
      return {
        rows: page,
        next: rows.length > limit ? z.object({ email: z.string() }).parse(page.at(-1)).email : null,
      };
    }),
  );

  router.get(
    "/contacts/export",
    route(async (query, owner, request) => {
      const { search, tag, list, sort } = checked(contactQuery, request.query);
      const { rows } = await query(
        `${contactProjection} where ${filter} order by c.email ${sort} limit $5`,
        [owner, search, tag ?? null, list ?? null, maxRows + 1],
      );
      if (rows.length > maxRows || Buffer.byteLength(JSON.stringify(rows)) > 2 * 1024 * 1024)
        throw new ApiError("PAYLOAD_TOO_LARGE");
      const contacts = z
        .array(z.object({ email: z.string(), values: z.record(z.string(), z.string()) }))
        .parse(rows);
      const keys = [...new Set(contacts.flatMap(({ values }) => Object.keys(values)))].sort();
      return csv([
        ["email", ...keys],
        ...contacts.map(({ email, values }) => [
          email,
          ...keys.map((key) => (Object.hasOwn(values, key) ? values[key]! : "")),
        ]),
      ]);
    }),
  );

  router.get(
    "/recipients/catalog",
    route(async (query, owner) => {
      const fields = await query(
        "select id,field_key as key,label as name from public.contact_fields where user_id=$1 order by field_key,id",
        [owner],
      );
      const tags = await query(
        "select id,label as name from public.contact_tags where user_id=$1 order by label,id",
        [owner],
      );
      const lists = await query(
        "select id,name from public.recipient_lists where user_id=$1 order by name,id",
        [owner],
      );
      return { fields: fields.rows, tags: tags.rows, lists: lists.rows };
    }),
  );

  for (const [kind, { table, column, schema }] of Object.entries(taxonomies)) {
    router.post(
      `/recipients/${kind}`,
      parseJsonBody,
      route(async (query, owner, request) => {
        const input = checked(schema, request.body);
        await lockContacts(query, owner);
        const name = input.name;
        const result =
          "key" in input
            ? await query(
                "insert into public.contact_fields(user_id,label,field_key) values($1,$2,$3) on conflict do nothing returning id",
                [owner, name, input.key],
              )
            : await query(
                `insert into public.${table}(user_id,${column}) values($1,$2) on conflict do nothing returning id`,
                [owner, name],
              );
        if (!result.rows.length) throw new ApiError("RECIPIENT_CONFLICT");
        return result.rows[0];
      }),
    );
    router.put(
      `/recipients/${kind}/:id`,
      parseJsonBody,
      route(async (query, owner, request) => {
        const input = checked(schema, request.body);
        const id = checked(uuid, request.params.id);
        await lockContacts(query, owner);
        if ("key" in input || kind === "tags") {
          const test = "key" in input ? "field_key=$3" : "lower(label)=lower($3)";
          const dup = await query(
            `select 1 from public.${table} where user_id=$1 and id<>$2 and ${test}`,
            [owner, id, "key" in input ? input.key : input.name],
          );
          if (dup.rows.length) throw new ApiError("RECIPIENT_CONFLICT");
        }
        const result =
          "key" in input
            ? await query(
                "update public.contact_fields set label=$3,field_key=$4 where user_id=$1 and id=$2 returning id",
                [owner, id, input.name, input.key],
              )
            : await query(
                `update public.${table} set ${column}=$3 where user_id=$1 and id=$2 returning id`,
                [owner, id, input.name],
              );
        return requireRow(result.rows);
      }),
    );
    router.delete(
      `/recipients/${kind}/:id`,
      route(async (query, owner, request) => {
        const id = checked(uuid, request.params.id);
        await lockContacts(query, owner);
        requireRow(
          (
            await query(`delete from public.${table} where user_id=$1 and id=$2 returning id`, [
              owner,
              id,
            ])
          ).rows,
        );
        return null;
      }),
    );
  }

  router.post(
    "/contacts/import/validate",
    parsePayload,
    route(async (query, owner, request) => {
      const { emails } = checked(
        z.strictObject({ emails: z.array(emailAddress).max(maxRows) }),
        request.body,
      );
      const { rows } = await query(
        "select email from public.contacts where user_id=$1 and email=any($2::text[]) order by email",
        [owner, emails],
      );
      return z
        .array(z.object({ email: z.string() }))
        .parse(rows)
        .map(({ email }) => email);
    }),
  );

  router.post(
    "/contacts/import",
    parsePayload,
    route(async (query, owner, request) => {
      const input = checked(
        z.strictObject({
          rows: z.array(row.omit({ id: true })).max(maxRows),
          mode: z.enum(["skip", "update"]),
          list: uuid.optional(),
        }),
        request.body,
      );
      const valid = input.rows
        .filter(({ included }) => included)
        .map(({ email, values }) => ({
          email: checked(emailAddress, email),
          values,
        }));
      const emails = valid.map(({ email }) => email);
      if (new Set(emails).size !== emails.length) throw new ApiError("RECIPIENT_CONFLICT");
      await lockContacts(query, owner);
      if (input.list)
        requireRow(
          (
            await query("select id from public.recipient_lists where user_id=$1 and id=$2", [
              owner,
              input.list,
            ])
          ).rows,
        );
      const inserted = await query(
        `insert into public.contacts(user_id,email)
       select $1,email from unnest($2::text[]) as input(email)
       on conflict (user_id,email) do nothing returning email`,
        [owner, emails],
      );
      const newEmails = new Set(
        z
          .array(z.object({ email: z.string() }))
          .parse(inserted.rows)
          .map(({ email }) => email),
      );
      const updates =
        input.mode === "update" ? valid : valid.filter(({ email }) => newEmails.has(email));
      await assertContactFields(
        query,
        owner,
        [...new Set(updates.flatMap(({ values }) => Object.keys(values)))],
        true,
      );
      await upsertContactValues(query, owner, updates);
      if (input.list)
        await query(
          `insert into public.recipient_list_members(user_id,list_id,contact_id)
      select $1,$2,id from public.contacts where user_id=$1 and email=any($3::text[])
      on conflict do nothing`,
          [owner, input.list, emails],
        );
      return {
        created: newEmails.size,
        updated: input.mode === "update" ? valid.length - newEmails.size : 0,
        skipped: input.mode === "skip" ? valid.length - newEmails.size : 0,
        excluded: input.rows.length - valid.length,
      };
    }),
  );

  router.put(
    "/contacts/:id",
    parsePayload,
    route(async (query, owner, request) => {
      const id = checked(uuid, request.params.id);
      const input = checked(
        z.strictObject({ email: emailAddress, values: fieldValues, tags: ids, lists: ids }),
        request.body,
      );
      await lockContacts(query, owner);
      requireRow(
        (await query("select id from public.contacts where user_id=$1 and id=$2", [owner, id]))
          .rows,
      );
      await assertContactFields(query, owner, Object.keys(input.values), false);
      const duplicate = await query(
        "select id from public.contacts where user_id=$1 and email=$2 and id<>$3",
        [owner, input.email, id],
      );
      if (duplicate.rows.length) throw new ApiError("RECIPIENT_CONFLICT");
      requireRow(
        (
          await query(
            "update public.contacts set email=$3 where user_id=$1 and id=$2 returning id",
            [owner, id, input.email],
          )
        ).rows,
      );
      await query("delete from public.contact_field_values where user_id=$1 and contact_id=$2", [
        owner,
        id,
      ]);
      await upsertContactValues(query, owner, [input]);

      const memberships = [
        { table: "contact_tag_members", target: "contact_tags", key: "tag_id", ids: input.tags },
        {
          table: "recipient_list_members",
          target: "recipient_lists",
          key: "list_id",
          ids: input.lists,
        },
      ];
      for (const membership of memberships) {
        const selected = [...new Set(membership.ids)];
        const visible = await query(
          `select id from public.${membership.target} where user_id=$1 and id=any($2::uuid[])`,
          [owner, selected],
        );
        if (visible.rows.length !== selected.length) throw new ApiError("NOT_FOUND");
        await query(`delete from public.${membership.table} where user_id=$1 and contact_id=$2`, [
          owner,
          id,
        ]);
        await query(
          `insert into public.${membership.table}(user_id,contact_id,${membership.key})
        select $1,$2,id from unnest($3::uuid[]) as items(id)`,
          [owner, id, selected],
        );
      }
      return { id };
    }),
  );

  router.delete(
    "/contacts/:id",
    route(async (query, owner, request) => {
      const id = checked(uuid, request.params.id);
      await lockContacts(query, owner);
      requireRow(
        (
          await query("delete from public.contacts where user_id=$1 and id=$2 returning id", [
            owner,
            id,
          ])
        ).rows,
      );
      return null;
    }),
  );

  router.post(
    "/recipients/sources",
    parseJsonBody,
    route(async (query, owner, request) => {
      return selectContactSources(query, owner, checked(sourcesSchema, request.body));
    }),
  );
}
