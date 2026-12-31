import { randomUUID } from "node:crypto";
import { DeleteObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import sanitizeHtml from "sanitize-html";
import sharp from "sharp";
import { z } from "zod";
import { ApiError } from "../../middleware/errors.ts";
import { asOwner, type Database, type Query } from "./database.ts";

export const maxImageBytes = 5 * 1024 * 1024;
const quotaBytes = 50 * 1024 * 1024;
const imagePath = /^\/images\/([a-f\d-]{36})\.(png|jpg)$/;
export interface ImageStorage {
  origin: string;
  put(key: string, bytes: Buffer, type: string): Promise<void>;
  remove(key: string): Promise<void>;
}

export function openImageStorage(env: NodeJS.ProcessEnv): ImageStorage | undefined {
  const bucket = env.BULKMAILER_IMAGE_BUCKET;
  const origin = env.BULKMAILER_IMAGE_ORIGIN;
  const region = env.BULKMAILER_IMAGE_AWS_REGION;
  if (!bucket && !origin && !region) return;
  if (!bucket || !origin || !region || !/^https:\/\/[a-z0-9-]+\.cloudfront\.net$/.test(origin)) {
    throw new Error("Invalid image storage configuration");
  }
  const s3 = new S3Client({ region, maxAttempts: 2 });
  return {
    origin,
    async put(key, bytes, type) {
      await s3.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: key,
          Body: bytes,
          ContentType: type,
          CacheControl: "public, max-age=86400",
          ServerSideEncryption: "AES256",
          IfNoneMatch: "*",
        }),
        { abortSignal: AbortSignal.timeout(7000) },
      );
    },
    async remove(key) {
      await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }), {
        abortSignal: AbortSignal.timeout(7000),
      });
    },
  };
}

export async function normalizeImage(input: Buffer) {
  if (!Buffer.isBuffer(input) || input.length === 0 || input.length > maxImageBytes) {
    throw new ApiError("VALIDATION_ERROR");
  }
  const png = input.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  const jpeg = input[0] === 255 && input[1] === 216 && input[2] === 255;
  if (!png && !jpeg) throw new ApiError("VALIDATION_ERROR");
  const extension = png ? "png" : "jpg";
  try {
    const decoder = sharp(input, { limitInputPixels: 16_000_000, failOn: "warning" });
    const metadata = await decoder.metadata();
    if (
      metadata.format !== (png ? "png" : "jpeg") ||
      !metadata.width ||
      !metadata.height ||
      metadata.width > 6000 ||
      metadata.height > 6000 ||
      (metadata.pages ?? 1) > 1
    ) {
      throw new Error("Invalid image dimensions");
    }
    const rotated = decoder.rotate();
    const bytes = await (png ? rotated.png() : rotated.jpeg({ quality: 88 }))
      .timeout({ seconds: 4 })
      .toBuffer();
    if (bytes.length > maxImageBytes) throw new Error("Normalized image exceeds the upload limit");
    return { extension, bytes, type: png ? "image/png" : "image/jpeg" };
  } catch {
    throw new ApiError("VALIDATION_ERROR");
  }
}

export async function uploadImage(
  database: Database,
  storage: ImageStorage,
  owner: string,
  input: Buffer,
  consume?: (query: Query) => Promise<void>,
) {
  const image = await normalizeImage(input);
  const id = randomUUID();
  await asOwner(database, owner, async (query) => {
    await consume?.(query);
    await query("select pg_advisory_xact_lock(hashtextextended($1, 6))", [owner]);
    const result = await query(
      "select coalesce(sum(size_bytes), 0)::int as bytes from public.image_assets where user_id = $1",
      [owner],
    );
    const { bytes } = z.object({ bytes: z.number() }).parse(result.rows[0]);
    if (bytes + image.bytes.length > quotaBytes) throw new ApiError("IMAGE_QUOTA");
    await query(
      "insert into public.image_assets (id, user_id, extension, size_bytes) values ($1,$2,$3,$4)",
      [id, owner, image.extension, image.bytes.length],
    );
  });
  const key = "images/" + id + "." + image.extension;
  try {
    await storage.put(key, image.bytes, image.type);
  } catch {
    throw new ApiError("DEPENDENCY_UNAVAILABLE");
  }
  await asOwner(database, owner, async (query) => {
    const result = await query(
      "update public.image_assets set state = 'ready' where id = $1 and state = 'pending' returning id",
      [id],
    );
    if (!result.rows.length) throw new ApiError("DEPENDENCY_UNAVAILABLE");
  });
  return { url: storage.origin + "/" + key };
}

export async function replaceImageReferences(
  query: Query,
  target: "template_id" | "signature_id" | "campaign_id",
  id: string,
  html: string,
  assetOrigin?: string,
) {
  if (!assetOrigin) return;
  const known = new Map<string, string>();
  sanitizeHtml(html, {
    transformTags: {
      img: (tagName, attrs) => {
        const url = URL.parse(attrs.src ?? "");
        if (url?.origin !== assetOrigin) return { tagName, attribs: attrs };
        const match = imagePath.exec(url.pathname);
        if (!match || url.search || url.hash || !z.uuid().safeParse(match[1]).success) {
          throw new ApiError("VALIDATION_ERROR");
        }
        known.set(match[1]!, match[2]!);
        return { tagName, attribs: attrs };
      },
    },
  });
  // Insert before removing stale links so retained assets never lose their reference.
  for (const [image, extension] of [...known.entries()].sort()) {
    const { rows } = await query(
      "select 1 from public.image_assets where id = $1 and extension = $2 and state = 'ready' union all select 1 where public.can_reference_shared_image($1, $2)",
      [image, extension],
    );
    if (!rows.length) throw new ApiError("VALIDATION_ERROR");
    await query(
      `insert into public.image_references (image_id, ${target}) values ($1,$2) on conflict do nothing`,
      [image, id],
    );
  }
  await query(
    `delete from public.image_references where ${target} = $1 and not (image_id = any($2::uuid[]))`,
    [id, [...known.keys()]],
  );
}

export async function copyTemplateImages(
  query: Query,
  sourceId: string,
  target: "template_id" | "campaign_id",
  id: string,
) {
  await query(
    `insert into public.image_references (image_id, ${target})
    select image_id, $2 from public.image_references where template_id = $1 order by image_id on conflict do nothing`,
    [sourceId, id],
  );
  await query(
    `delete from public.image_references as current where current.${target} = $2 and not exists
    (select from public.image_references source where source.template_id = $1 and source.image_id = current.image_id)`,
    [sourceId, id],
  );
}
