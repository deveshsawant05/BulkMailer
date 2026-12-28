import type { RequestHandler } from "express";
import { ApiError } from "../../middleware/errors.ts";
import type { VerifyUser } from "./verify-user.ts";

export function me(verifyUser: VerifyUser): RequestHandler {
  return async (request, response) => {
    response.setHeader("Cache-Control", "no-store");
    const authorization = request.headersDistinct.authorization;
    const accessToken =
      authorization?.length === 1 &&
      /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/i.exec(
        authorization[0] ?? "",
      )?.[1];
    if (!accessToken) throw new ApiError("UNAUTHENTICATED");

    const identity = await verifyUser(accessToken);
    if (identity.status === "invalid") throw new ApiError("UNAUTHENTICATED");
    if (identity.status === "forbidden") throw new ApiError("FORBIDDEN");
    if (identity.status !== "verified") throw new ApiError("DEPENDENCY_UNAVAILABLE");

    response.json({ data: { id: identity.userId } });
  };
}
