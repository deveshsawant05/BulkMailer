import { createServer } from "node:http";
import sharp from "sharp";
import { createApp } from "./app.ts";
import { ConfigurationError, readConfig } from "./config/env.ts";
import { createLogger } from "./lib/logger.ts";
import { createUserVerifier } from "./modules/auth/verify-user.ts";
import { readFileTransferOrigin } from "./modules/data/file-transfer.ts";
import { openImageStorage } from "./modules/data/image-storage.ts";
import { openAttachmentStorage } from "./modules/data/attachment-storage.ts";
import { openPersistence } from "./modules/data/pools.ts";

import { googleGmail, readGmailConfig } from "./modules/gmail/google.ts";

import { readLiveApproval } from "./modules/delivery/live-approval.ts";
import { openDelivery } from "./modules/delivery/runtime.ts";

const logger = createLogger();

function start() {
  try {
    process.loadEnvFile();
  } catch (error) {
    if (!error || typeof error !== "object" || !("code" in error) || error.code !== "ENOENT") {
      throw error;
    }
  }
  const config = readConfig(process.env);
  if (process.env.NODE_ENV === "production") {
    sharp.cache(false);
    sharp.concurrency(1);
  }
  const persistence = openPersistence(process.env, () =>
    logger.error({ event: "database_pool_error" }),
  );
  const gmailConfig = readGmailConfig(process.env);
  const gmailProvider = gmailConfig
    ? { config: gmailConfig, google: googleGmail(gmailConfig) }
    : undefined;
  const delivery = persistence && openDelivery(process.env, persistence.gmailWriter, logger);
  const app = createApp({
    deliveryLive:
      delivery?.environment === "development"
        ? readLiveApproval(process.env, gmailProvider)
        : undefined,
    deliverySecret: delivery?.secret,
    deliveryEnvironment: process.env.NODE_ENV === "production" ? "deployed" : "development",
    fileTransferOrigin: readFileTransferOrigin(process.env.BULKMAILER_FILE_TRANSFER_ORIGIN),
    verifyUser: createUserVerifier(config),
    restrictedOwnerId: config.restrictedOwnerId,
    logger,
    gmailProvider,
    imageStorage: openImageStorage(process.env),
    attachmentStorage: openAttachmentStorage(process.env),
    ...persistence,
  });
  const server = createServer(
    {
      requestTimeout: 15_000,
      headersTimeout: 10_000,
      keepAliveTimeout: 5_000,
      connectionsCheckingInterval: 1_000,
    },
    app,
  );
  server.on("error", () => {
    logger.error({ event: "server_error" });
    process.exitCode = 1;
    if (server.listening) server.close();
  });

  let stopping = false;
  function shutdown() {
    if (stopping) return;
    stopping = true;
    const deadline = setTimeout(() => server.closeAllConnections(), 8_000).unref();
    server.close(async (error) => {
      clearTimeout(deadline);
      if (error) process.exitCode = 1;
      try {
        await delivery?.close();
        await persistence?.close();
      } catch {
        logger.error({ event: "database_pool_close_error" });
        process.exitCode = 1;
      }
      logger.info({ event: "server_stopped" });
    });
  }

  server.listen(config.port, config.host, () => logger.info({ event: "server_listening" }));
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

try {
  start();
} catch (error) {
  const fields = error instanceof ConfigurationError ? error.fields : undefined;
  logger.error({ event: "startup_failed", fields });
  process.exitCode = 1;
}
