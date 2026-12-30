import { OAuth2Client } from "google-auth-library";
import { z } from "zod";

export const GMAIL_SEND = "https://www.googleapis.com/auth/gmail.send";
export const GMAIL_SCOPE = "openid email " + GMAIL_SEND;
export const GOOGLE_ISSUER = "https://accounts.google.com";
const CALLBACK_PATH = "/api/auth/gmail/callback";
const TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
const SEND_ENDPOINT = "https://gmail.googleapis.com/gmail/v1/users/me/messages/send";

export function readGmailConfig(env: NodeJS.ProcessEnv) {
  const clientId = env.GMAIL_CLIENT_ID;
  const clientSecret = env.GMAIL_CLIENT_SECRET;
  const rawKey = env.GMAIL_ENCRYPTION_KEY;
  const redirectUri = env.GMAIL_REDIRECT_URI;
  if (!clientId && !clientSecret && !rawKey && !redirectUri) return;
  const key = Buffer.from(rawKey ?? "", "base64url");
  const callback = URL.parse(redirectUri ?? "");
  const localHttp =
    env.NODE_ENV !== "production" &&
    callback?.protocol === "http:" &&
    ["localhost", "127.0.0.1", "[::1]"].includes(callback.hostname);
  if (
    !clientId ||
    !/^[\w-]+\.apps\.googleusercontent\.com$/.test(clientId) ||
    !clientSecret ||
    !/^[\w-]+$/.test(clientSecret) ||
    key.length !== 32 ||
    key.toString("base64url") !== rawKey ||
    !callback ||
    !(callback.protocol === "https:" || localHttp) ||
    redirectUri !== callback.origin + CALLBACK_PATH
  )
    throw new Error("Invalid Gmail OAuth configuration");
  return { clientId, clientSecret, key, redirectUri };
}

export type GmailConfig = NonNullable<ReturnType<typeof readGmailConfig>>;
export type GoogleIdentity = { issuer: string; subject: string; email: string };

const providerToken = z
  .string()
  .min(1)
  .max(5000)
  .regex(/^[!-~]+$/);
const tokenResponse = z.object({
  access_token: providerToken,
  refresh_token: providerToken.optional(),
  token_type: z.string(),
  expires_in: z.number().int().positive(),
  scope: z.string().max(1024).optional(),
  id_token: z.string().max(12000).optional(),
});
const grants = new Set(GMAIL_SCOPE.split(" "));

export function matchesGmailGrant(scope: string) {
  const actual = new Set(
    scope
      .trim()
      .split(/\s+/)
      .map((item) => (item === "https://www.googleapis.com/auth/userinfo.email" ? "email" : item)),
  );
  return actual.size === grants.size && [...actual].every((item) => grants.has(item));
}

// This address is inserted in the two fixed MIME headers. Quoted local parts and header syntax
// are unnecessary for Google-hosted addresses and are deliberately refused.
export const senderAddress = z
  .email()
  .max(254)
  .regex(/^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9.-]+$/);

export function googleIdentity(
  value: unknown,
  clientId: string,
  nonce: string,
): GoogleIdentity | null {
  const parsed = z
    .object({
      iss: z.enum([GOOGLE_ISSUER, "accounts.google.com"]),
      sub: z.string().regex(/^[\x21-\x7e]{1,255}$/),
      aud: z.literal(clientId),
      azp: z.literal(clientId).optional(),
      exp: z.number().int(),
      nonce: z.literal(nonce),
      email_verified: z.literal(true),
      email: senderAddress,
      hd: z.string().min(1).optional(),
    })
    .safeParse(value);
  if (!parsed.success || parsed.data.exp <= Date.now() / 1000) return null;
  const { sub, email, hd } = parsed.data;
  // Google's verified email is authoritative for Gmail and Google-managed domains.
  // The Gmail send result separately establishes acceptance for this connection.
  if (!email.toLowerCase().endsWith("@gmail.com") && !hd) return null;
  return { issuer: GOOGLE_ISSUER, subject: sub, email };
}

type Exchange =
  | { status: "authorized"; identity: GoogleIdentity; refreshToken?: string }
  | { status: "grant_mismatch" | "unsupported" | "provider_failed" };
type Refresh =
  | { status: "authorized"; accessToken: string }
  | { status: "reconnect_required" | "provider_failed" };
export type SendOutcome = "accepted" | "rejected" | "uncertain" | "reconnect_required";
export type GoogleGmail = {
  exchange(code: string, verifier: string, nonce: string): Promise<Exchange>;
  refresh(refreshToken: string): Promise<Refresh>;
  send(accessToken: string, address: string): Promise<SendOutcome>;
};

export function googleGmail(config: GmailConfig, request = fetch): GoogleGmail {
  const oidc = new OAuth2Client({
    clientId: config.clientId,
    transporterOptions: { timeout: 2500, retry: false },
  });

  async function token(parameters: Record<string, string>) {
    const response = await request(TOKEN_ENDPOINT, {
      method: "POST",
      body: new URLSearchParams({
        ...parameters,
        client_id: config.clientId,
        client_secret: config.clientSecret,
      }),
      redirect: "error",
      signal: AbortSignal.timeout(3000),
    });
    const payload: unknown = await response.json().catch(() => null);
    if (response.ok) {
      const result = tokenResponse.safeParse(payload);
      return {
        data: result.success && /^bearer$/i.test(result.data.token_type) ? result.data : null,
      };
    }
    const error = z.object({ error: z.string() }).safeParse(payload);
    return {
      data: null,
      error: error.success && response.status === 400 ? error.data.error : null,
    };
  }

  return {
    async exchange(code, verifier, nonce) {
      try {
        const { data } = await token({
          code,
          code_verifier: verifier,
          grant_type: "authorization_code",
          redirect_uri: config.redirectUri,
        });
        if (!data?.id_token) return { status: "provider_failed" };
        if (!matchesGmailGrant(data.scope ?? "")) return { status: "grant_mismatch" };
        const ticket = await oidc.verifyIdToken({
          idToken: data.id_token,
          audience: config.clientId,
        });
        const identity = googleIdentity(ticket.getPayload(), config.clientId, nonce);
        if (!identity) return { status: "unsupported" };
        return { status: "authorized", identity, refreshToken: data.refresh_token };
      } catch {
        return { status: "provider_failed" };
      }
    },
    async refresh(refreshToken) {
      try {
        const { data, error } = await token({
          grant_type: "refresh_token",
          refresh_token: refreshToken,
        });
        if (error === "invalid_grant" || error === "invalid_scope")
          return { status: "reconnect_required" };
        if (!data) return { status: "provider_failed" };
        // Google may omit scope on refresh, in which case the original verified grant applies.
        if (data.scope !== undefined && !matchesGmailGrant(data.scope))
          return { status: "reconnect_required" };
        return { status: "authorized", accessToken: data.access_token };
      } catch {
        return { status: "provider_failed" };
      }
    },
    async send(accessToken, address) {
      if (!senderAddress.safeParse(address).success) return "rejected";
      const message = [
        "From: " + address,
        "To: " + address,
        "Subject: BulkMailer sender verification",
        "MIME-Version: 1.0",
        "Content-Type: text/plain; charset=utf-8",
        "",
        "This message was sent at your request to verify your Gmail sender in BulkMailer.",
        "",
      ].join("\r\n");
      try {
        const response = await request(SEND_ENDPOINT, {
          method: "POST",
          headers: { Authorization: "Bearer " + accessToken, "Content-Type": "application/json" },
          body: JSON.stringify({ raw: Buffer.from(message).toString("base64url") }),
          redirect: "error",
          signal: AbortSignal.timeout(4000),
        });
        if (response.ok) {
          const accepted = z.object({ id: z.string().min(1) }).safeParse(await response.json());
          return accepted.success ? "accepted" : "uncertain";
        }
        if (response.status === 401) {
          await response.body?.cancel();
          return "reconnect_required";
        }
        if (response.status >= 400 && response.status < 500 && response.status !== 408) {
          await response.body?.cancel();
          return "rejected";
        }
        await response.body?.cancel();
        return "uncertain";
      } catch {
        return "uncertain";
      }
    },
  };
}
