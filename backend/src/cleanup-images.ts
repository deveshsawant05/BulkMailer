import pg from "pg";
import { z } from "zod";
import { openImageStorage } from "./modules/data/image-storage.ts";

try {
  process.loadEnvFile();
} catch (error) {
  if (!error || typeof error !== "object" || !("code" in error) || error.code !== "ENOENT")
    throw error;
}

const asset = z.object({ id: z.uuid(), extension: z.enum(["jpg", "png"]) });
const storage = openImageStorage(process.env);
const url = process.env.BULKMAILER_IMAGE_MAINTENANCE_DATABASE_URL;
if (!storage || !url) {
  console.error("Image storage and maintenance database access must be configured.");
  process.exit(1);
}
const parsed = new URL(url);
if (parsed.search || parsed.hash || !["postgres:", "postgresql:"].includes(parsed.protocol)) {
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
  for (let index = 0; index < 100; index++) {
    const candidate = await pool.query(`select id, extension from public.claim_expired_image()`);
    if (!candidate.rows.length) break;
    const { id, extension } = asset.parse(candidate.rows[0]);
    await storage.remove("images/" + id + "." + extension);
    await pool.query("select public.finish_expired_image($1)", [id]);
    removed++;
  }
  console.info("Expired images removed", removed);
} catch {
  console.error("Image cleanup paused. The next run can retry any claimed object.");
  process.exitCode = 1;
} finally {
  await pool.end();
}
