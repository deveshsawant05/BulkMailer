import { extname } from "node:path";
import sharp from "sharp";
import { z } from "zod";
import { ApiError } from "../../middleware/errors.ts";
import { isAttachmentArchive, validateAttachmentArchive } from "./attachment-archive.ts";

// Product storage allowances use decimal MB. Template image allowances use MiB.
export const maxAttachmentBytes = 10_000_000;
export const attachmentQuotaBytes = 250_000_000;

const segment = z
  .string()
  .min(1)
  .max(255)
  .refine(
    (value) =>
      value.isWellFormed() &&
      Buffer.byteLength(value) <= 255 &&
      Boolean(value.trim()) &&
      value !== "." &&
      value !== ".." &&
      !/[\\/:\p{Cc}\p{Bidi_Control}]/u.test(value),
  );

export const attachmentMetadata = z
  .strictObject({
    filename: segment,
    relativePath: z.string().max(1024).nullable(),
    common: z.boolean(),
  })
  .superRefine(({ filename, relativePath }, context) => {
    if (relativePath === null) return;
    const parts = relativePath.split("/");
    if (
      parts.length < 2 ||
      parts.at(-1) !== filename ||
      parts.some((part) => !segment.safeParse(part).success)
    ) {
      context.addIssue({
        code: "custom",
        path: ["relativePath"],
        message: "Invalid relative path",
      });
    }
  });

const imageFormats = { ".png": "png", ".jpg": "jpeg", ".jpeg": "jpeg" } as const;

export async function validateAttachmentBytes(filename: string, bytes: Buffer) {
  if (!bytes.length) throw new ApiError("VALIDATION_ERROR");
  if (bytes.length > maxAttachmentBytes) throw new ApiError("PAYLOAD_TOO_LARGE");
  const extension = extname(filename).toLowerCase();
  if (isAttachmentArchive(extension))
    return validateAttachmentArchive(extension, bytes, validateAttachmentBytes);

  if (extension === ".pdf") {
    if (
      /^%PDF-(?:1\.[0-7]|2\.0)[\r\n]/.test(bytes.subarray(0, 16).toString("latin1")) &&
      /%%EOF[\t\r\n ]*$/.test(bytes.subarray(-1024).toString("latin1"))
    )
      return "application/pdf";
  }
  if (extension === ".txt" || extension === ".csv") {
    try {
      const content = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      if (!/[^\P{Cc}\t\r\n]/u.test(content)) {
        return extension === ".csv" ? "text/csv" : "text/plain";
      }
    } catch {
      throw new ApiError("VALIDATION_ERROR");
    }
  }
  if (Object.hasOwn(imageFormats, extension)) {
    const expected = imageFormats[extension as keyof typeof imageFormats];
    try {
      const image = sharp(bytes, { limitInputPixels: 16_000_000, failOn: "warning" });
      const metadata = await image.metadata();
      if (metadata.format === expected && (metadata.pages ?? 1) === 1) {
        await image.raw().timeout({ seconds: 4 }).toBuffer();
        return "image/" + expected;
      }
    } catch {
      throw new ApiError("VALIDATION_ERROR");
    }
  }
  throw new ApiError("VALIDATION_ERROR");
}
