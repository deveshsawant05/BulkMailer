import express from "express";
import helmet from "helmet";
import type { Logger } from "pino";
import { createLogger } from "./lib/logger.ts";
import { handleErrors, notFound } from "./middleware/errors.ts";
import { requestContext } from "./middleware/request-context.ts";
import { me } from "./modules/auth/me.ts";
import type { VerifyUser } from "./modules/auth/verify-user.ts";
import type { Database } from "./modules/data/database.ts";
import { dataRoutes } from "./modules/data/routes.ts";
import { credentialBridge, type GmailBridge } from "./modules/gmail/credential-bridge.ts";
import { health } from "./modules/health/health.ts";

export function createApp({
  verifyUser,
  logger = createLogger(),
  gmailBridge,
  database,
}: {
  verifyUser: VerifyUser;
  logger?: Logger;
  gmailBridge?: GmailBridge;
  database?: Database;
}) {
  const app = express();
  app.disable("x-powered-by");
  app.disable("trust proxy");
  app.disable("etag");
  app.use(requestContext(logger));
  app.use(helmet());

  app.get("/health", health);
  app.get("/api/v1/me", me(verifyUser));
  if (gmailBridge)
    app.post("/api/v1/internal/gmail-connection", ...credentialBridge(verifyUser, gmailBridge));
  if (database) app.use("/api/v1", dataRoutes(database, verifyUser));

  app.use(notFound);
  app.use(handleErrors(logger));
  return app;
}
