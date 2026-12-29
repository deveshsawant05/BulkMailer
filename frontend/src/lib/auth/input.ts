import { z } from "zod";

const name = z
  .string()
  .max(160)
  .trim()
  .min(1, "Enter a name.")
  .regex(/^(?=.*\p{L})[\p{L}\p{M}\p{Zs}'’ʼ.\-‐‑]+$/u, "Enter a valid name.");

export const email = z.string().max(254).trim().pipe(z.email("Enter a valid email address."));
export const MIN_PASSWORD_LENGTH = 8;
const loginPassword = z
  .string()
  .min(1)
  .max(1024)
  .refine((value) => value.isWellFormed());
const password = loginPassword
  .refine(
    (value) => [...value].length >= MIN_PASSWORD_LENGTH,
    `Use at least ${MIN_PASSWORD_LENGTH} characters.`,
  )
  .refine((value) => new TextEncoder().encode(value).length <= 72, "Use at most 72 UTF-8 bytes.");
const challenge = z.string().min(1).max(4096).optional();
const destination = z.string().max(80).optional();

export const authInputs = {
  login: z.strictObject({
    email,
    password: loginPassword,
    next: destination,
    captchaToken: challenge,
  }),
  signup: z.strictObject({
    firstName: name,
    lastName: name,
    email,
    password,
    next: destination,
    captchaToken: challenge,
  }),
  emailRequest: z.strictObject({ email, next: destination, captchaToken: challenge }),
  resend: z.strictObject({ email, captchaToken: challenge }),
  reset: z.strictObject({ password }),
  logout: z.strictObject({ scope: z.enum(["local", "global"]) }),
};

export function parseForm<T extends z.ZodType>(schema: T, form: unknown) {
  if (!(form instanceof FormData)) return schema.safeParse(undefined);

  const fields = new Map<string, string>();
  for (const [key, value] of form) {
    if (
      fields.size >= 8 ||
      key.length > 32 ||
      typeof value !== "string" ||
      value.length > 4096 ||
      fields.has(key)
    ) {
      return schema.safeParse(undefined);
    }
    fields.set(key, value);
  }
  return schema.safeParse(Object.fromEntries(fields));
}

export const PENDING_SIGNUP_COOKIE = "bulkmailer-signup-link";

export function emailLinkToken(value: string | null) {
  return value && /^[A-Za-z0-9_-]{20,256}$/.test(value) ? value : undefined;
}
