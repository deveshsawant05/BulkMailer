import { randomUUID } from "node:crypto";
import type { RequestHandler } from "express";
import type { Logger } from "pino";

export function requestContext(logger: Logger): RequestHandler {
  return (_request, response, next) => {
    const requestId = randomUUID();
    const start = performance.now();
    response.setHeader("X-Request-Id", requestId);
    response.on("finish", () => {
      logger.info({
        event: "request_completed",
        requestId,
        status: response.statusCode,
        durationMs: Math.round(performance.now() - start),
      });
    });
    next();
  };
}
