import type { RequestHandler } from "express";
import { requireVerifiedUser } from "./require-user.ts";
import type { VerifyUser } from "./verify-user.ts";

export function me(verifyUser: VerifyUser): RequestHandler {
  return async (request, response) => {
    response.setHeader("Cache-Control", "no-store");
    const id = await requireVerifiedUser(request, verifyUser);
    response.json({ data: { id } });
  };
}
