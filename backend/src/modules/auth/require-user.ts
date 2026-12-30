import type { Request } from "express";
import { ApiError } from "../../middleware/errors.ts";
import type { VerifyUser } from "./verify-user.ts";

export function bearerToken(request: Request) {
  const authorization = request.headersDistinct.authorization;
  const accessToken =
    authorization?.length === 1 &&
    /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/i.exec(authorization[0] ?? "")?.[1];
  if (!accessToken) throw new ApiError("UNAUTHENTICATED");

  return accessToken;
}

export async function requireVerifiedUser(
  request: Request,
  verifyUser: VerifyUser,
): Promise<string> {
  const identity = await verifyUser(bearerToken(request));
  if (identity.status === "invalid") throw new ApiError("UNAUTHENTICATED");
  if (identity.status === "forbidden") throw new ApiError("FORBIDDEN");
  if (identity.status !== "verified") throw new ApiError("DEPENDENCY_UNAVAILABLE");
  return identity.userId;
}
