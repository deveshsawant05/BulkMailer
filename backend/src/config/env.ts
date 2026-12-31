import { isIP } from "node:net";
import { z } from "zod";
import { isPublicSupabaseKey } from "./public-key.ts";

function isSupabaseOrigin(value: string): boolean {
  const authority = /^https?:\/\/([^/]+)\/?$/i.exec(value)?.[1];
  if (!authority || /[\p{Cc}\s\\?#@%]/u.test(value)) return false;

  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" || /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(authority)
    );
  } catch {
    return false;
  }
}

const schema = z.object({
  HOST: z
    .string()
    .refine((host) => host === "localhost" || isIP(host) !== 0)
    .default("127.0.0.1"),
  PORT: z
    .string()
    .regex(/^\d{1,5}$/)
    .transform(Number)
    .pipe(z.number().int().min(1).max(65535))
    .default(4000),
  SUPABASE_URL: z
    .string()
    .refine(isSupabaseOrigin)
    .transform((value) => new URL(value).origin),
  SUPABASE_PUBLISHABLE_KEY: z.string().refine(isPublicSupabaseKey),
  BULKMAILER_RESTRICTED_ACCESS: z.enum(["false", "true"]).default("false"),
  BULKMAILER_RESTRICTED_OWNER_ID: z.uuid().optional(),
});

export type Config = {
  host: string;
  port: number;
  supabaseUrl: string;
  supabasePublishableKey: string;
  restrictedOwnerId?: string;
};

export class ConfigurationError extends Error {
  readonly fields: readonly string[];

  constructor(fields: string[]) {
    super("Backend configuration is invalid.");
    this.fields = fields;
  }
}

export function readConfig(env: NodeJS.ProcessEnv): Config {
  const result = schema.safeParse(env);
  if (!result.success) {
    throw new ConfigurationError([
      ...new Set(result.error.issues.map((issue) => String(issue.path[0]))),
    ]);
  }

  const config = result.data;
  const restricted = config.BULKMAILER_RESTRICTED_ACCESS === "true";
  if (restricted && !config.BULKMAILER_RESTRICTED_OWNER_ID)
    throw new ConfigurationError(["BULKMAILER_RESTRICTED_OWNER_ID"]);
  return {
    host: config.HOST,
    port: config.PORT,
    supabaseUrl: config.SUPABASE_URL,
    supabasePublishableKey: config.SUPABASE_PUBLISHABLE_KEY,
    ...(restricted ? { restrictedOwnerId: config.BULKMAILER_RESTRICTED_OWNER_ID } : {}),
  };
}
