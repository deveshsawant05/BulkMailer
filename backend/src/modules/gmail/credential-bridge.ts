import { createHash, timingSafeEqual } from "node:crypto";
import type { RequestHandler } from "express";
import { z } from "zod";
import { ApiError, parseJsonBody } from "../../middleware/errors.ts";
import { requireVerifiedUser } from "../auth/require-user.ts";
import type { VerifyUser } from "../auth/verify-user.ts";

const ciphertext = z
  .string()
  .max(7000)
  .regex(/^[a-f0-9]{32}:(?:[a-f0-9]{2})+:[a-f0-9]{32}$/);
const credentialInput = z.strictObject({
  gmailEmail: z.email().max(254),
  encryptedAccessToken: ciphertext,
  encryptedRefreshToken: ciphertext,
  expiresAt: z.iso.datetime({ offset: true }).nullable(),
  scope: z.string().max(1024).nullable(),
});

export type GmailBridge = {
  serviceSecret: string;
  save(userId: string, input: z.infer<typeof credentialInput>): Promise<void>;
};

export function credentialBridge(verifyUser: VerifyUser, bridge: GmailBridge): RequestHandler[] {
  // A 32-byte random base64url secret, provisioned separately from all user and database tokens.
  if (!/^[A-Za-z0-9_-]{43}$/.test(bridge.serviceSecret))
    throw new Error("Gmail bridge service authentication is not configured.");
  const digest = (value: string) => createHash("sha256").update(value).digest();
  const expected = digest(bridge.serviceSecret);

  return [
    (request, response, next) => {
      response.setHeader("Cache-Control", "no-store");
      const supplied = request.headersDistinct["x-bulkmailer-bridge-key"];
      if (supplied?.length !== 1 || !timingSafeEqual(expected, digest(supplied[0] ?? "")))
        throw new ApiError("NOT_FOUND");
      next();
    },
    async (request, response, next) => {
      response.locals.verifiedUserId = await requireVerifiedUser(request, verifyUser);
      next();
    },
    parseJsonBody,
    async (request, response) => {
      const userId: unknown = response.locals.verifiedUserId;
      if (typeof userId !== "string") throw new ApiError("UNAUTHENTICATED");
      const input = credentialInput.safeParse(request.body);
      if (!input.success) throw new ApiError("VALIDATION_ERROR");
      await bridge.save(userId, input.data);
      response.status(204).end();
    },
  ];
}
