import express from "express";
import helmet from "helmet";
import type { Logger } from "pino";
import { createLogger } from "./lib/logger.ts";
import { ApiError, handleErrors, notFound } from "./middleware/errors.ts";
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
import { mountDeliveryExecution, type DeliveryEnvironment } from "./modules/delivery/runtime.ts";
import { health } from "./modules/health/health.ts";

// Share one slot across file bodies, image decoding and MIME preparation on the deployed host.
function singleOperation() {
  let busy = false;
  return () => {
    if (busy) throw new ApiError("RESOURCE_BUSY");
    busy = true;
    return () => {
      busy = false;
    };
  };
}

export function createApp({
  verifyUser,
  logger = createLogger(),
  gmailWriter,
  gmailProvider,
  database,
  imageStorage,
  attachmentStorage,
  deliverySecret,
  deliveryEnvironment = "development",
  deliveryLive,
  deliverySyntheticRequest,
  fileTransferOrigin,
  restrictedOwnerId,
}: {
  verifyUser: VerifyUser;
  logger?: Logger;
  gmailWriter?: Database;
  gmailProvider?: { config: GmailConfig; google: GoogleGmail };
  database?: Database;
  imageStorage?: ImageStorage;
  attachmentStorage?: AttachmentStorage;
  deliverySecret?: string;
  deliveryEnvironment?: DeliveryEnvironment;
  deliveryLive?: LiveApproval;
  deliverySyntheticRequest?: typeof fetch;
  fileTransferOrigin?: string;
  restrictedOwnerId?: string;
}) {
  const app = express();
  const admitHeavyOperation = deliveryEnvironment === "deployed" ? singleOperation() : undefined;
  app.disable("x-powered-by");
  app.disable("trust proxy");
  app.disable("etag");
  app.use(requestContext(logger));
  app.use(helmet());
  if (restrictedOwnerId) {
    app.use("/api/v1", (request, _response, next) => {
      const grant = request.get("X-File-Transfer");
      if (grant && grant.split(".", 1)[0] !== restrictedOwnerId) throw new ApiError("FORBIDDEN");
      next();
    });
  }

  app.get("/health", health);
  app.get("/api/v1/me", me(verifyUser));
  if (gmailWriter)
    app.use(
      "/api/v1/gmail",
      gmailRoutes(gmailWriter, verifyUser, gmailProvider, deliveryEnvironment === "development"),
    );
  if (database && gmailWriter && deliverySecret) {
    mountDeliveryExecution(app, {
      database,
      writer: gmailWriter,
      secret: deliverySecret,
      environment: deliveryEnvironment,
      live: deliveryLive,
      syntheticRequest: deliverySyntheticRequest,
      storage: attachmentStorage,
      logger,
      admitHeavyOperation,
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
        deliveryEnvironment === "development" ? deliveryLive : undefined,
        deliveryEnvironment,
        fileTransferOrigin,
        admitHeavyOperation,
      ),
    );

  app.use(notFound);
  app.use(handleErrors(logger));
  return app;
}
