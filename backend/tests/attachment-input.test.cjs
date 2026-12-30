const assert = require("node:assert/strict");
const test = require("node:test");
const sharp = require("sharp");

const {
  attachmentMetadata,
  maxAttachmentBytes,
  validateAttachmentBytes,
} = require("../dist/modules/data/attachment-input.js");

test("validates display filenames and relative paths without changing their spelling", () => {
  const metadata = {
    filename: "Résumé; June.pdf",
    relativePath: "June/Résumé; June.pdf",
    common: false,
  };
  assert.deepEqual(attachmentMetadata.parse(metadata), metadata);
  for (const path of [
    "../Résumé; June.pdf",
    "/Résumé; June.pdf",
    "June/other.pdf",
    "C:/Résumé; June.pdf",
  ]) {
    assert.equal(attachmentMetadata.safeParse({ ...metadata, relativePath: path }).success, false);
  }
  assert.equal(
    attachmentMetadata.safeParse({ ...metadata, filename: "line\rbreak.pdf" }).success,
    false,
  );
});

test("checks actual bytes, rejects oversized files, and rejects executable or disguised input", async () => {
  const png = await sharp({
    create: { width: 2, height: 2, channels: 3, background: "white" },
  })
    .png()
    .toBuffer();
  assert.equal(await validateAttachmentBytes("image.png", png), "image/png");
  assert.equal(await validateAttachmentBytes("sheet.csv", Buffer.from("Email,Name\n")), "text/csv");
  await assert.rejects(validateAttachmentBytes("image.jpg", png), { code: "VALIDATION_ERROR" });
  await assert.rejects(validateAttachmentBytes("image.png", png.subarray(0, 24)), {
    code: "VALIDATION_ERROR",
  });
  await assert.rejects(validateAttachmentBytes("broken.pdf", Buffer.from("%PDF-1.7\n")), {
    code: "VALIDATION_ERROR",
  });
  await assert.rejects(validateAttachmentBytes("program.exe", png), { code: "VALIDATION_ERROR" });
  await assert.rejects(validateAttachmentBytes("program.txt", Buffer.from([77, 90, 0, 0])), {
    code: "VALIDATION_ERROR",
  });
  await assert.rejects(validateAttachmentBytes("large.txt", Buffer.alloc(maxAttachmentBytes + 1)), {
    code: "PAYLOAD_TOO_LARGE",
  });
});
