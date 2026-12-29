import pg, { type PoolConfig } from "pg";
import { ApiError } from "../../middleware/errors.ts";
import type { GmailBridge } from "../gmail/credential-bridge.ts";
import type { Database } from "./database.ts";

export function restrictedDatabase(
  pool: Database,
  expected: "bulkmailer_app" | "bulkmailer_gmail_writer",
): Database {
  const forbidden = expected === "bulkmailer_app" ? "bulkmailer_gmail_writer" : "bulkmailer_app";
  return {
    async connect() {
      const client = await pool.connect().catch(() => {
        throw new ApiError("DEPENDENCY_UNAVAILABLE");
      });
      try {
        const { rows } = await client.query(
          `select 1 from pg_catalog.pg_roles
           where rolname = current_user
             and not (rolsuper or rolbypassrls or rolcreaterole or rolcreatedb or rolreplication)
             and pg_catalog.pg_has_role(current_user, $1::name, 'USAGE')
             and not pg_catalog.pg_has_role(current_user, $2::name, 'MEMBER')
             and not exists (
               select 1 from pg_catalog.pg_class c
               join pg_catalog.pg_namespace n on n.oid = c.relnamespace
               where n.nspname in ('public', 'private', 'auth')
                 and pg_catalog.pg_has_role(current_user, c.relowner, 'MEMBER')
             )`,
          [expected, forbidden],
        );
        if (rows.length !== 1)
          throw new Error("PostgreSQL login is outside the persistence role boundary");
        return client;
      } catch (error) {
        client.release(true);
        throw error;
      }
    },
  };
}

export function gmailWriter(writer: Database, serviceSecret: string): GmailBridge {
  return {
    serviceSecret,
    async save(userId, input) {
      const client = await writer.connect();
      try {
        await client.query("select private.save_gmail_connection($1, $2, $3, $4, $5, $6)", [
          userId,
          input.gmailEmail,
          input.encryptedAccessToken,
          input.encryptedRefreshToken,
          input.expiresAt,
          input.scope,
        ]);
      } catch (error) {
        client.release(true);
        throw error;
      }
      client.release();
    },
  };
}

export function openPersistence(env: NodeJS.ProcessEnv, poolError: () => void) {
  const appUrl = env.BULKMAILER_DATABASE_URL;
  const writerUrl = env.BULKMAILER_GMAIL_WRITER_DATABASE_URL;
  const serviceSecret = env.BULKMAILER_GMAIL_BRIDGE_KEY;
  if (!appUrl && !writerUrl && !serviceSecret) return undefined;
  if (!appUrl || !writerUrl || !serviceSecret || !/^[A-Za-z0-9_-]{43}$/.test(serviceSecret))
    throw new Error("Incomplete Phase 4 persistence configuration");

  function settings(connectionString: string): PoolConfig {
    const url = URL.parse(connectionString);
    if (
      !url ||
      !["postgres:", "postgresql:"].includes(url.protocol) ||
      !url.username ||
      !url.password ||
      !url.hostname ||
      url.pathname.length <= 1 ||
      url.search ||
      url.hash
    )
      throw new Error("Invalid PostgreSQL connection configuration");
    const loopback = ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
    return {
      connectionString,
      ssl: loopback && env.NODE_ENV !== "production" ? false : { rejectUnauthorized: true },
      connectionTimeoutMillis: 3000,
      statement_timeout: 5000,
      query_timeout: 6000,
      max: 4,
    };
  }

  const appSettings = settings(appUrl);
  const writerSettings = settings(writerUrl);
  if (
    decodeURIComponent(new URL(appUrl).username) === decodeURIComponent(new URL(writerUrl).username)
  )
    throw new Error("PostgreSQL application and credential logins must be different");

  const application = new pg.Pool(appSettings);
  const writer = new pg.Pool(writerSettings);
  application.on("error", poolError);
  writer.on("error", poolError);
  return {
    database: restrictedDatabase(application, "bulkmailer_app"),
    gmailBridge: gmailWriter(restrictedDatabase(writer, "bulkmailer_gmail_writer"), serviceSecret),
    async close() {
      await Promise.all([application.end(), writer.end()]);
    },
  };
}
