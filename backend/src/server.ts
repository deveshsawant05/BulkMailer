import { createServer } from "node:http";
import { createApp } from "./app.ts";
import { ConfigurationError, readConfig } from "./config/env.ts";
import { createLogger } from "./lib/logger.ts";
import { createUserVerifier } from "./modules/auth/verify-user.ts";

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
  const app = createApp({ verifyUser: createUserVerifier(config), logger });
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
    server.close((error) => {
      clearTimeout(deadline);
      if (error) process.exitCode = 1;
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
