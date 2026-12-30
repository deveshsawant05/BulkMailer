import { z } from "zod";
import { maxBatchBytes, maxColumns, maxContactBytes, maxRows } from "./recipient-input.ts";
import { ApiError } from "../../middleware/errors.ts";
import type { Query } from "./database.ts";

type ContactValues = { email: string; values: Record<string, string> };

export function requireRow<T>(rows: T[]) {
  if (!rows.length) throw new ApiError("NOT_FOUND");
  return rows[0]!;
}

// Serialize contact and taxonomy writes for one owner. Other owners use independent transactions.
export async function lockContacts(query: Query, owner: string) {
  await query("select pg_advisory_xact_lock(hashtextextended('contacts:' || $1, 0))", [owner]);
}

export const contactProjection = `
  select c.id,c.email,
    coalesce((select jsonb_object_agg(f.field_key,v.value) from public.contact_field_values v
      join public.contact_fields f on (f.user_id,f.id)=(v.user_id,v.field_id)
      where (v.user_id,v.contact_id)=(c.user_id,c.id)), '{}'::jsonb) as values,
    array(select tag_id from public.contact_tag_members where (user_id,contact_id)=(c.user_id,c.id) order by tag_id) as tags,
    array(select list_id from public.recipient_list_members where (user_id,contact_id)=(c.user_id,c.id) order by list_id) as lists
  from public.contacts c`;

export const sourcesSchema = z.strictObject({
  contacts: z.array(z.uuid()).max(maxRows),
  lists: z.array(z.uuid()).max(maxRows),
});

export async function selectContactSources(
  query: Query,
  owner: string,
  input: z.infer<typeof sourcesSchema>,
) {
  const contacts = [...new Set(input.contacts)];
  const lists = [...new Set(input.lists)];
  for (const [table, selected] of [
    ["contacts", contacts],
    ["recipient_lists", lists],
  ] as const) {
    const result = await query(
      `select id from public.${table} where user_id=$1 and id=any($2::uuid[])`,
      [owner, selected],
    );
    if (result.rows.length !== selected.length) throw new ApiError("NOT_FOUND");
  }
  const result = await query(
    `${contactProjection} where c.user_id=$1 and (
    c.id=any($2::uuid[]) or exists(select 1 from public.recipient_list_members
    where user_id=$1 and contact_id=c.id and list_id=any($3::uuid[])))
    order by c.email limit $4`,
    [owner, contacts, lists, maxRows + 1],
  );
  if (
    result.rows.length > maxRows ||
    Buffer.byteLength(JSON.stringify(result.rows)) > maxBatchBytes
  )
    throw new ApiError("PAYLOAD_TOO_LARGE");
  return z
    .array(
      z.object({
        id: z.uuid(),
        email: z.string(),
        values: z.record(z.string(), z.string()),
        tags: z.array(z.uuid()),
        lists: z.array(z.uuid()),
      }),
    )
    .parse(result.rows);
}

export async function assertContactFields(
  query: Query,
  owner: string,
  keys: string[],
  create: boolean,
) {
  if (create) {
    await query(
      `insert into public.contact_fields(user_id,field_key,label)
       select $1,key,key from unnest($2::text[]) as input(key)
       on conflict (user_id,field_key) do nothing`,
      [owner, keys],
    );
  } else {
    const { rows } = await query(
      "select field_key from public.contact_fields where user_id=$1 and field_key=any($2::text[])",
      [owner, keys],
    );
    if (rows.length !== keys.length) throw new ApiError("VALIDATION_ERROR");
  }
}

export async function upsertContactValues(query: Query, owner: string, rows: ContactValues[]) {
  await query(
    `insert into public.contact_field_values(user_id,contact_id,field_id,value)
     select $1,c.id,f.id,v.value from jsonb_to_recordset($2::jsonb) as input(email text, data jsonb)
     join public.contacts c on c.user_id=$1 and c.email=input.email
     cross join lateral jsonb_each_text(input.data) v
     join public.contact_fields f on f.user_id=$1 and f.field_key=v.key
     on conflict (user_id,contact_id,field_id) do update set value=excluded.value`,
    [owner, JSON.stringify(rows.map(({ email, values }) => ({ email, data: values })))],
  );
  const { rows: oversized } = await query(
    `select c.id from public.contacts c
     join public.contact_field_values v on (v.user_id,v.contact_id)=(c.user_id,c.id)
     join public.contact_fields f on (f.user_id,f.id)=(v.user_id,v.field_id)
     where c.user_id=$1 and c.email=any($2::text[]) group by c.id
     having count(*)>$3 or sum(octet_length(to_json(v.value)::text)+octet_length(f.field_key)+4)+1>$4
     limit 1`,
    [owner, rows.map(({ email }) => email), maxColumns, maxContactBytes],
  );
  if (oversized.length) throw new ApiError("PAYLOAD_TOO_LARGE");
}
