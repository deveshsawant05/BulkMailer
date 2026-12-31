import express from "express";
import helmet from "helmet";
import type { Logger } from "pino";
import { createLogger } from "./lib/logger.ts";
import { handleErrors, notFound } from "./middleware/errors.ts";
import { requestContext } from "./middleware/request-context.ts";
import { me } from "./modules/auth/me.ts";
import type { VerifyUser } from "./modules/auth/verify-user.ts";
import type { Database } from "./modules/data/database.ts";
import type { ImageStorage } from "./modules/data/image-storage.ts";
import type { AttachmentStorage } from "./modules/data/attachment-storage.ts";
import { dataRoutes } from "./modules/data/routes.ts";
import type { GmailConfig, GoogleGmail } from "./modules/gmail/google.ts";
import { gmailRoutes } from "./modules/gmail/routes.ts";
import type { LiveApproval } from "./modules/delivery/live-approval.ts";
import { mountDeliveryExecution } from "./modules/delivery/runtime.ts";
import { health } from "./modules/health/health.ts";

export function createApp({
  verifyUser,
  logger = createLogger(),
  gmailWriter,
  gmailProvider,
  database,
  imageStorage,
  attachmentStorage,
  deliverySecret,
  deliveryLive,
  deliverySyntheticRequest,
}: {
  verifyUser: VerifyUser;
  logger?: Logger;
  gmailWriter?: Database;
  gmailProvider?: { config: GmailConfig; google: GoogleGmail };
  database?: Database;
  imageStorage?: ImageStorage;
  attachmentStorage?: AttachmentStorage;
  deliverySecret?: string;
  deliveryLive?: LiveApproval;
  deliverySyntheticRequest?: typeof fetch;
}) {
  const app = express();
  app.disable("x-powered-by");
  app.disable("trust proxy");
  app.disable("etag");
  app.use(requestContext(logger));
  app.use(helmet());

  app.get("/health", health);
  app.get("/api/v1/me", me(verifyUser));
  if (gmailWriter) app.use("/api/v1/gmail", gmailRoutes(gmailWriter, verifyUser, gmailProvider));
  if (database && gmailWriter && deliverySecret) {
    mountDeliveryExecution(app, {
      database,
      writer: gmailWriter,
      secret: deliverySecret,
      live: deliveryLive,
      syntheticRequest: deliverySyntheticRequest,
      storage: attachmentStorage,
      logger,
    });
  }
  if (database)
    app.use(
      "/api/v1",
      dataRoutes(
        database,
        verifyUser,
        imageStorage,
        attachmentStorage,
        Boolean(deliverySecret),
        deliveryLive,
      ),
    );

  app.use(notFound);
  app.use(handleErrors(logger));
  return app;
}
