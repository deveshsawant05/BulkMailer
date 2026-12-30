import type { Request, RequestHandler, Router } from "express";
import { z } from "zod";
import { ApiError, parseJsonBody } from "../../middleware/errors.ts";
import type { Query } from "./database.ts";
import {
  definitions,
  legacyDesign,
  renderExamples,
  safeEmail,
  object,
  standardDesign,
  standardHtml,
  subject,
  variableKeys,
  visualDesign,
} from "./email-content.ts";
import { copyTemplateImages, replaceImageReferences } from "./image-storage.ts";

const uuid = z.uuid();
const editorKind = z.enum(["standard", "visual"]);
const name = z.string().trim().min(1).max(160);
const input = z.strictObject({
  name,
  description: z.string().trim().max(1000).optional(),
  subject_template: subject,
  body_template: z
    .string()
    .max(1024 * 1024)
    .optional(),
  editor_kind: editorKind.optional(),
  editor_content: z.record(z.string(), z.unknown()).optional(),
  category_slug: z.string().max(40).nullable().optional(),
  variables: definitions.optional(),
  revision: z.number().int().nonnegative().optional(),
});
const signature = z.strictObject({ name, body_html: z.string().min(1).max(25000) });

type Route = (
  operation: (query: Query, owner: string, request: Request) => Promise<unknown>,
) => RequestHandler;

export function checked<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new ApiError("VALIDATION_ERROR");
  return result.data;
}
export function first<T>(rows: Array<T>) {
  if (!rows.length) throw new ApiError("NOT_FOUND");
  return rows[0]!;
}
export const rowId = (request: Request) => checked(uuid, request.params.id);

function serialize(row: unknown, detail: boolean) {
  const value = z
    .object({ body_template: z.string(), editor_content: z.unknown() })
    .passthrough()
    .parse(row);
  const content = value.editor_content;
  let editorContent = null;
  if (detail) {
    if (object(content)) {
      editorContent =
        value.editor_kind === "visual" ? visualDesign(content) : standardDesign(content);
    } else {
      editorContent = legacyDesign(value.body_template);
    }
  }
  return {
    ...value,
    body_template: safeEmail(value.body_template),
    editor_content: editorContent,
  };
}

const templateRead = `select t.*, exists(select from public.template_favourites f
  where f.template_id=t.id and f.user_id=$1) as favourite,
  coalesce((select jsonb_agg(jsonb_build_object('key', v.variable_key, 'fallback', v.fallback, 'required', v.required) order by v.variable_key)
    from public.template_variables v where v.template_id=t.id), '[]'::jsonb) as variables
  from public.templates t`;

export function templateRoutes(
  router: Router,
  route: Route,
  parsePayload: RequestHandler,
  assetOrigin?: string,
) {
  const read = async (query: Query, owner: string, id: string) =>
    serialize(first((await query(templateRead + " where t.id=$2", [owner, id])).rows), true);

  router.post(
    "/template-preview",
    parsePayload,
    route(async (_query, _owner, request) => {
      const preview = checked(
        z.strictObject({
          editor_kind: editorKind,
          editor_content: z.record(z.string(), z.unknown()),
          body_template: z.string().max(1024 * 1024),
          subject_template: subject,
          variables: definitions,
        }),
        request.body,
      );
      const body =
        preview.editor_kind === "standard"
          ? standardHtml(preview.editor_content)
          : safeEmail(preview.body_template);
      return renderExamples(
        body,
        preview.subject_template,
        Object.fromEntries(
          preview.variables
            .filter((variable) => variable.fallback !== null)
            .map((variable) => [variable.key, variable.fallback!]),
        ),
      );
    }),
  );
  router.get(
    "/template-categories",
    route(
      async (query) =>
        (await query("select slug,label from public.template_categories order by label")).rows,
    ),
  );
  router.get(
    "/templates",
    route(async (query, owner) =>
      (
        await query(templateRead + " where t.user_id=$1 order by t.updated_at desc,t.id", [owner])
      ).rows.map((row) => serialize(row, false)),
    ),
  );
  router.get(
    "/template-library",
    route(async (query, owner) =>
      (
        await query(templateRead + " where t.user_id is null order by t.name,t.id", [owner])
      ).rows.map((row) => serialize(row, false)),
    ),
  );
  router.get(
    "/templates/:id",
    route(async (query, owner, request) => read(query, owner, rowId(request))),
  );
  router.post(
    "/templates/:id/examples",
    parseJsonBody,
    route(async (query, owner, request) => {
      const values = checked(
        z.record(z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,63}$/), z.string().max(500)),
        request.body,
      );
      const row = z
        .object({ body_template: z.string(), subject_template: subject })
        .parse(await read(query, owner, rowId(request)));
      return renderExamples(row.body_template, row.subject_template, values);
    }),
  );

  async function save(query: Query, owner: string, request: Request, id?: string) {
    const values = checked(input, request.body);
    const current = id
      ? z
          .object({ editor_kind: editorKind, editor_content: z.unknown(), revision: z.number() })
          .parse(
            first(
              (
                await query(
                  "select editor_kind, editor_content, revision from public.templates where user_id=$1 and id=$2 for update",
                  [owner, id],
                )
              ).rows,
            ),
          )
      : null;
    const kind = values.editor_kind ?? current?.editor_kind ?? "visual";
    if (
      current &&
      (kind !== current.editor_kind || (current.editor_content && values.revision === undefined))
    ) {
      throw new ApiError("VALIDATION_ERROR");
    }
    if (current && values.revision !== undefined && current.revision !== values.revision)
      throw new ApiError("SAVE_CONFLICT");
    if (values.editor_content && JSON.stringify(values.editor_content).length > 1024 * 1024)
      throw new ApiError("PAYLOAD_TOO_LARGE");
    if ((values.editor_kind || current?.editor_content) && !values.editor_content)
      throw new ApiError("VALIDATION_ERROR");
    const content = values.editor_content
      ? kind === "visual"
        ? visualDesign(values.editor_content)
        : standardDesign(values.editor_content)
      : null;
    const body =
      kind === "standard" && content
        ? standardHtml(content)
        : safeEmail(values.body_template ?? "");
    if (!body) throw new ApiError("VALIDATION_ERROR");
    if (
      values.category_slug &&
      !(
        await query("select 1 from public.template_categories where slug=$1", [
          values.category_slug,
        ])
      ).rows.length
    ) {
      throw new ApiError("VALIDATION_ERROR");
    }
    const fields = [
      owner,
      values.name,
      values.description ?? "",
      values.subject_template,
      body,
      values.category_slug ?? null,
      content ? JSON.stringify(content) : null,
    ];
    const result = id
      ? await query(
          `update public.templates set name=$2,description=$3,subject_template=$4,body_template=$5,
        category_slug=$6,editor_content=$7,revision=revision+1 where user_id=$1 and id=$8 returning id`,
          [...fields, id],
        )
      : await query(
          `insert into public.templates(user_id,name,description,subject_template,body_template,category_slug,editor_content,editor_kind)
        values($1,$2,$3,$4,$5,$6,$7,$8) returning id`,
          [...fields, kind],
        );
    const savedId = z.object({ id: uuid }).parse(first(result.rows)).id;
    const keys = new Map(values.variables?.map((variable) => [variable.key, variable]));
    for (const discovered of variableKeys(values.subject_template, body)) {
      if (!keys.has(discovered)) keys.set(discovered, { key: discovered, fallback: null });
    }
    if (keys.size > 100) throw new ApiError("VALIDATION_ERROR");
    await query("delete from public.template_variables where template_id=$1", [savedId]);
    for (const [key, { fallback, required }] of keys) {
      await query(
        "insert into public.template_variables(template_id,variable_key,fallback,required) values($1,$2,$3,$4)",
        [savedId, key, fallback, required ?? true],
      );
    }
    await replaceImageReferences(query, "template_id", savedId, body, assetOrigin);
    return read(query, owner, savedId);
  }
  router.post(
    "/templates",
    parsePayload,
    route((query, owner, request) => save(query, owner, request)),
  );
  router.put(
    "/templates/:id",
    parsePayload,
    route((query, owner, request) => save(query, owner, request, rowId(request))),
  );
  router.patch(
    "/templates/:id",
    parseJsonBody,
    route(async (query, owner, request) => {
      const id = rowId(request);
      const values = checked(z.strictObject({ name }), request.body);
      first(
        (
          await query(
            "update public.templates set name=$3,revision=revision+1 where id=$1 and user_id=$2 returning id",
            [id, owner, values.name],
          )
        ).rows,
      );
      return read(query, owner, id);
    }),
  );
  router.delete(
    "/templates/:id",
    route(async (query, owner, request) => {
      first(
        (
          await query("delete from public.templates where id=$1 and user_id=$2 returning id", [
            rowId(request),
            owner,
          ])
        ).rows,
      );
      return null;
    }),
  );
  router.put(
    "/templates/:id/favourite",
    parseJsonBody,
    route(async (query, owner, request) => {
      const id = rowId(request);
      const { favourite } = checked(z.strictObject({ favourite: z.boolean() }), request.body);
      first(
        (await query("select id from public.templates where id=$1 and user_id=$2", [id, owner]))
          .rows,
      );
      await query(
        favourite
          ? "insert into public.template_favourites(template_id,user_id) values($1,$2) on conflict do nothing"
          : "delete from public.template_favourites where template_id=$1 and user_id=$2",
        [id, owner],
      );
      return null;
    }),
  );
  router.post(
    "/templates/:id/copy",
    route(async (query, owner, request) => {
      const source = rowId(request);
      const row = first(
        (
          await query(
            `insert into public.templates(user_id,name,description,subject_template,body_template,category_slug,editor_content,editor_kind)
      select $1,left(name,153)||' (copy)',description,subject_template,body_template,category_slug,editor_content,editor_kind
      from public.templates where id=$2 returning id`,
            [owner, source],
          )
        ).rows,
      );
      const { id } = z.object({ id: uuid }).parse(row);
      await query(
        `insert into public.template_variables(template_id,variable_key,required,fallback)
      select $1,variable_key,required,fallback from public.template_variables where template_id=$2`,
        [id, source],
      );
      await copyTemplateImages(query, source, "template_id", id);
      return read(query, owner, id);
    }),
  );

  router.get(
    "/signatures",
    route(async (query, owner) => {
      const result = await query(
        "select id,name,body_html from public.signatures where user_id=$1 order by name,id",
        [owner],
      );
      return result.rows.map((row) => {
        const saved = z.object({ id: uuid, name, body_html: z.string() }).parse(row);
        return { ...saved, body_html: safeEmail(saved.body_html) };
      });
    }),
  );
  async function saveSignature(query: Query, owner: string, request: Request, id?: string) {
    const value = checked(signature, request.body);
    const html = safeEmail(value.body_html);
    if (!html) throw new ApiError("VALIDATION_ERROR");
    const result = id
      ? await query(
          `update public.signatures set name=$2,body_html=$3
      where user_id=$1 and id=$4 returning id,name,body_html`,
          [owner, value.name, html, id],
        )
      : await query(
          "insert into public.signatures(user_id,name,body_html) values($1,$2,$3) returning id,name,body_html",
          [owner, value.name, html],
        );
    const saved = z.object({ id: uuid, name, body_html: z.string() }).parse(first(result.rows));
    await replaceImageReferences(query, "signature_id", saved.id, html, assetOrigin);
    return saved;
  }
  router.post(
    "/signatures",
    parsePayload,
    route((query, owner, request) => saveSignature(query, owner, request)),
  );
  router.put(
    "/signatures/:id",
    parsePayload,
    route((query, owner, request) => saveSignature(query, owner, request, rowId(request))),
  );
  router.delete(
    "/signatures/:id",
    route(async (query, owner, request) => {
      first(
        (
          await query("delete from public.signatures where id=$1 and user_id=$2 returning id", [
            rowId(request),
            owner,
          ])
        ).rows,
      );
      return null;
    }),
  );
}
