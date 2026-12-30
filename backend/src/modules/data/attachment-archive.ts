import { extname } from "node:path";
import { crc32 } from "node:zlib";
import { fromBufferPromise } from "yauzl";
import { ApiError } from "../../middleware/errors.ts";

const office = {
  ".docx": [
    "word/document.xml",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ],
  ".xlsx": ["xl/workbook.xml", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
  ".pptx": [
    "ppt/presentation.xml",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ],
} as const;

export function isAttachmentArchive(extension: string) {
  return extension === ".zip" || Object.hasOwn(office, extension);
}

export async function validateAttachmentArchive(
  extension: string,
  bytes: Buffer,
  validateLeaf: (filename: string, bytes: Buffer) => Promise<string>,
) {
  const officeFormat = office[extension as keyof typeof office];
  try {
    if (bytes.readUInt32LE(0) !== 0x04034b50) throw new Error("ZIP signature missing");
    const zip = await fromBufferPromise(bytes, {
      lazyEntries: true,
      autoClose: false,
      strictFileNames: true,
      validateEntrySizes: true,
    });
    try {
      if (zip.entryCount < 1 || zip.entryCount > 256) throw new Error("Entry count out of bounds");
      const seen = new Set<string>();
      let declared = 0;
      let manifest = "";
      const deadline = Date.now() + 8000;
      for await (const entry of zip.eachEntry()) {
        if (Date.now() >= deadline) throw new Error("Archive processing limit reached");
        const name = entry.fileName;
        const parts = name.replace(/\/$/, "").split("/");
        const mode = (entry.externalFileAttributes >>> 16) & 0xf000;
        if (
          !name.isWellFormed() ||
          name.length > 512 ||
          seen.has(name) ||
          parts.some((part) => !part || part === "." || part === "..") ||
          /[\\:\p{Cc}\p{Bidi_Control}]/u.test(name) ||
          ![0, 0x4000, 0x8000].includes(mode) ||
          entry.isEncrypted() ||
          ![0, 8].includes(entry.compressionMethod)
        )
          throw new Error("Unsafe entry");
        seen.add(name);
        declared += entry.uncompressedSize;
        if (
          declared > 40_000_000 ||
          entry.uncompressedSize > 10_000_000 ||
          entry.uncompressedSize > Math.max(100_000, entry.compressedSize * 200)
        )
          throw new Error("Archive expansion exceeds limit");
        if (name.endsWith("/") && entry.uncompressedSize === 0) continue;

        const suffix = name === "_rels/.rels" ? ".rels" : extname(name).toLowerCase();
        if (
          officeFormat
            ? !/\.(xml|rels|png|jpe?g)$/.test(suffix) ||
              /(?:^|\/)(?:embeddings|activex|externalLinks)\//i.test(name)
            : !/^\.(pdf|txt|csv|png|jpe?g)$/.test(suffix)
        )
          throw new Error("Unsupported entry");
        const stream = await zip.openReadStreamPromise(entry);
        const chunks: Buffer[] = [];
        let received = 0;
        let checksum = 0;
        for await (const chunk of stream) {
          const data = Buffer.from(chunk);
          received += data.length;
          checksum = crc32(data, checksum);
          if (received > entry.uncompressedSize) throw new Error("Invalid entry size");
          chunks.push(data);
        }
        if (checksum !== entry.crc32 || received !== entry.uncompressedSize) {
          throw new Error("Invalid entry checksum or size");
        }
        const payload = Buffer.concat(chunks, received);
        if (officeFormat && (suffix === ".xml" || suffix === ".rels")) {
          const xml = new TextDecoder("utf-8", { fatal: true }).decode(payload).trimStart();
          if (!xml.startsWith("<") || /<!DOCTYPE|<!ENTITY/.test(xml))
            throw new Error("Invalid XML");
          if (name === "[Content_Types].xml") manifest = xml;
        } else {
          await validateLeaf(name.replace(/^.*\//, ""), payload);
        }
      }
      if (
        officeFormat &&
        (!seen.has("_rels/.rels") ||
          !seen.has(officeFormat[0]) ||
          !manifest.includes(officeFormat[1] + ".main+xml") ||
          /macroEnabled|vbaProject|<!DOCTYPE/i.test(manifest))
      ) {
        throw new Error("Invalid or unsupported Office package");
      }
      return officeFormat?.[1] ?? "application/zip";
    } finally {
      zip.close();
    }
  } catch {
    throw new ApiError("VALIDATION_ERROR");
  }
}
