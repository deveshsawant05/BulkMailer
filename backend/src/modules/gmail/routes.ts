import { createHash, randomBytes } from "node:crypto";
import { Router, type Request } from "express";
import { z } from "zod";
import { ApiError, parseJsonBody } from "../../middleware/errors.ts";
import { bearerToken, requireVerifiedUser } from "../auth/require-user.ts";
import type { VerifyUser } from "../auth/verify-user.ts";
import type { Database } from "../data/database.ts";
import {
  GMAIL_SCOPE,
  GOOGLE_ISSUER,
  type GmailConfig,
  type GoogleGmail,
  senderAddress,
} from "./google.ts";
import { seal, unseal } from "./secrets.ts";

const opaque = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const startInput = z.strictObject({ connectionId: z.uuid().optional() });
const callbackInput = z.discriminatedUnion("cancelled", [
  z.strictObject({ state: opaque, cancelled: z.literal(true) }),
  z.strictObject({
    state: opaque,
    cancelled: z.literal(false),
    code: z
      .string()
      .min(1)
      .max(2048)
      .regex(/^[!-~]+$/),
  }),
]);
const attemptResult = z
  .object({
    connection_id: z.uuid().nullable(),
    verifier_ciphertext: z.string(),
    nonce: opaque,
    started_at: z.iso.datetime({ offset: true }),
  })
  .nullable();
const verificationClaim = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("claimed"),
    operation_id: z.uuid(),
    email: senderAddress,
    refresh_ciphertext: z.string(),
  }),
  z.object({ status: z.enum(["unavailable", "try_later", "reconnect_required"]) }),
]);
const mutationResult = z.object({ result: z.string() });
type Provider = { config: GmailConfig; google: GoogleGmail };

const sha256 = (text: string) => createHash("sha256").update(text).digest("base64url");
const randomValue = () => randomBytes(32).toString("base64url");

function sessionId(request: Request) {
  // Call only after Auth has validated the entire bearer JWT via getUser().
  try {
    const payload: unknown = JSON.parse(
      Buffer.from(bearerToken(request).split(".")[1] ?? "", "base64url").toString("utf8"),
    );
    return z.object({ session_id: z.uuid() }).parse(payload).session_id;
  } catch {
    throw new ApiError("UNAUTHENTICATED");
  }
}

function input<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new ApiError("VALIDATION_ERROR");
  return parsed.data;
}

export function gmailRoutes(
  writer: Database,
  verifyUser: VerifyUser,
  provider?: Provider,
  allowVerificationMail = true,
) {
  const router = Router();

  async function routine(sql: string, parameters: unknown[]) {
    const db = await writer.connect();
    try {
      return (await db.query(sql, parameters)).rows[0];
    } finally {
      db.release();
    }
  }

  const post = (path: string, handler: (request: Request, owner: string) => Promise<unknown>) => {
    router.post(path, parseJsonBody, async (request, response) => {
      response.setHeader("Cache-Control", "no-store");
      const owner = await requireVerifiedUser(request, verifyUser);
      response.json({ data: await handler(request, owner) });
    });
  };

  post("/oauth/start", async (request, owner) => {
    const { connectionId } = input(startInput, request.body);
    const session = sessionId(request);
    if (!provider) return { status: "unavailable" };
    const { config } = provider;
    const state = randomValue();
    const digest = sha256(state);
    const nonce = randomValue();
    const verifier = randomValue();
    const { result } = mutationResult.parse(
      await routine("select private.begin_gmail_oauth($1, $2, $3, $4, $5, $6) as result", [
        owner,
        session,
        connectionId ?? null,
        digest,
        seal(verifier, config.key, "state:" + digest),
        nonce,
      ]),
    );
    if (result !== "ok") return { status: result };
    const url = new URL("/o/oauth2/v2/auth", GOOGLE_ISSUER);
    url.search = new URLSearchParams({
      client_id: config.clientId,
      redirect_uri: config.redirectUri,
      response_type: "code",
      scope: GMAIL_SCOPE,
      state,
      nonce,
      code_challenge: sha256(verifier),
      code_challenge_method: "S256",
      access_type: "offline",
      prompt: "consent select_account",
    }).toString();
    return { status: "redirect", url: url.href };
  });

  post("/oauth/callback", async (request, owner) => {
    const payload = input(callbackInput, request.body);
    const session = sessionId(request);
    if (!provider) return { status: "unavailable" };
    const digest = sha256(payload.state);
    const { result } = z
      .object({ result: attemptResult })
      .parse(
        await routine("select private.consume_gmail_oauth($1, $2, $3) as result", [
          owner,
          session,
          digest,
        ]),
      );
    if (!result) return { status: "invalid_state" };
    if (payload.cancelled) return { status: "cancelled" };
    const { config, google } = provider;
    const verifier = unseal(result.verifier_ciphertext, config.key, "state:" + digest);
    const authorization = await google.exchange(payload.code, verifier, result.nonce);
    if (authorization.status !== "authorized") return authorization;

    const { issuer, subject, email } = authorization.identity;
    const refresh =
      authorization.refreshToken === undefined
        ? null
        : seal(authorization.refreshToken, config.key, "refresh:" + owner + ":" + config.clientId);
    const saved = mutationResult.parse(
      await routine(
        "select private.save_gmail_authorization($1, $2, $3, $4, $5, $6, $7, $8, $9) as result",
        [
          owner,
          result.connection_id,
          result.started_at,
          issuer,
          subject,
          email,
          refresh,
          config.clientId,
          GMAIL_SCOPE,
        ],
      ),
    );
    return { status: saved.result };
  });

  post("/:id/disconnect", async (request, owner) => {
    input(z.strictObject({}), request.body);
    const id = input(z.uuid(), request.params.id);
    const { result } = mutationResult.parse(
      await routine("select private.disconnect_gmail($1, $2) as result", [owner, id]),
    );
    return { status: result };
  });

  post("/:id/verify", async (request, owner) => {
    input(z.strictObject({}), request.body);
    const id = input(z.uuid(), request.params.id);
    if (!provider || !allowVerificationMail) return { status: "unavailable" };
    const { config, google } = provider;
    const { result } = z
      .object({ result: verificationClaim })
      .parse(
        await routine("select private.claim_gmail_verification($1, $2, $3, $4) as result", [
          owner,
          id,
          config.clientId,
          GMAIL_SCOPE,
        ]),
      );
    if (result.status !== "claimed") return { status: result.status };
    // An uncertain reservation remains durable if the process stops after Google's response.
    const refreshToken = unseal(
      result.refresh_ciphertext,
      config.key,
      "refresh:" + owner + ":" + config.clientId,
    );
    const refresh = await google.refresh(refreshToken);
    const outcome =
      refresh.status === "authorized"
        ? await google.send(refresh.accessToken, result.email)
        : refresh.status === "reconnect_required"
          ? "reconnect_required"
          : "rejected";
    if (outcome !== "uncertain") {
      await routine("select private.finish_gmail_verification($1, $2, $3)", [
        owner,
        result.operation_id,
        outcome,
      ]);
    }
    return { status: outcome };
  });

  return router;
}
