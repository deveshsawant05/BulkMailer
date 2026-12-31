const assert = require("node:assert/strict");
const { test } = require("node:test");
const { Readable } = require("node:stream");
const { S3Client } = require("@aws-sdk/client-s3");
const { openAttachmentStorage } = require("../dist/modules/data/attachment-storage.js");

test("attachment retrieval preserves bytes and rejects a truncated or oversized stream", async (t) => {
  t.mock.method(S3Client.prototype, "send", async () => ({
    Body: {
      transformToWebStream: () =>
        Readable.toWeb(Readable.from([Buffer.from("private "), Buffer.from("file")])),
    },
  }));
  const storage = openAttachmentStorage({ BULKMAILER_ATTACHMENT_BUCKET: "synthetic-bucket" });
  assert.deepEqual(await storage.get("attachments/fixture", 12), Buffer.from("private file"));
  await assert.rejects(storage.get("attachments/fixture", 13), /size mismatch/);
  await assert.rejects(storage.get("attachments/fixture", 11), /larger than its reservation/);
});
