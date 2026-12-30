import pg from "pg";
import { z } from "zod";
import { openAttachmentStorage } from "./modules/data/attachment-storage.ts";

try {
  process.loadEnvFile();
} catch (error) {
  if (!error || typeof error !== "object" || !("code" in error) || error.code !== "ENOENT")
    throw error;
}

const url = process.env.BULKMAILER_ATTACHMENT_MAINTENANCE_DATABASE_URL;
const storage = openAttachmentStorage(process.env);
if (!url || !storage) {
  console.error("Attachment bucket and maintenance database settings are required.");
  process.exit(1);
}
const parsed = URL.parse(url);
if (
  !parsed ||
  parsed.search ||
  parsed.hash ||
  !["postgres:", "postgresql:"].includes(parsed.protocol)
) {
  console.error("Invalid maintenance connection configuration.");
  process.exit(1);
}
const pool = new pg.Pool({
  connectionString: url,
  ssl: { rejectUnauthorized: true },
  max: 1,
  connectionTimeoutMillis: 5000,
});

let removed = 0;
try {
  while (removed < 100) {
    const { rows } = await pool.query("select * from public.claim_expired_attachment()");
    if (!rows.length) break;
    const { id, object_key } = z
      .object({
        id: z.uuid(),
        object_key: z.string().regex(/^attachments\/[0-9a-f-]{36}$/),
      })
      .parse(rows[0]);
    await storage.remove(object_key);
    await pool.query("select public.finish_expired_attachment($1)", [id]);
    removed++;
  }
  console.info("Expired attachments removed", removed);
} catch {
  console.error("Attachment cleanup paused. The next run can retry the claimed object.");
  process.exitCode = 1;
} finally {
  await pool.end();
}
