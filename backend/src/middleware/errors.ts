import type { ErrorRequestHandler, RequestHandler } from "express";
import express from "express";
import type { Logger } from "pino";

const apiErrors = {
  VALIDATION_ERROR: { status: 400, message: "Invalid request." },
  UNAUTHENTICATED: { status: 401, message: "Valid user credentials are required." },
  FORBIDDEN: { status: 403, message: "Verify your email to use this resource." },
  NOT_FOUND: { status: 404, message: "Resource not found." },
  SAVE_CONFLICT: { status: 409, message: "This template changed in another session." },
  RECIPIENT_CONFLICT: {
    status: 409,
    message: "Resolve the duplicate recipient or field before saving.",
  },
  RECIPIENT_STALE: {
    status: 409,
    message: "Recipients changed in another tab. Reload before saving.",
  },
  DRAFT_STALE: {
    status: 409,
    message: "Campaign settings changed in another tab. Reload before saving.",
  },
  REVIEW_STALE: { status: 409, message: "Campaign data changed. Validate the draft again." },
  SCHEDULE_AMBIGUOUS: {
    status: 400,
    message: "Choose the earlier or later occurrence of this local time.",
  },
  SCHEDULE_NONEXISTENT: {
    status: 400,
    message: "This local time does not exist. Choose another time.",
  },
  DELIVERY_CONFLICT: {
    status: 409,
    message: "The sender or campaign state changed. Reload and check current eligibility.",
  },
  INVALID_RECIPIENT: {
    status: 400,
    message: "Correct or exclude invalid recipient email addresses.",
  },
  INVALID_RECIPIENT_FILE: {
    status: 400,
    message: "The delimited file is empty, malformed, or contains an unsupported cell.",
  },
  IMAGE_QUOTA: { status: 422, message: "Image storage allowance exceeded." },
  ATTACHMENT_QUOTA: { status: 422, message: "Attachment storage allowance exceeded." },
  ATTACHMENT_CLEANUP_PENDING: {
    status: 409,
    message: "Remove campaign attachments and wait for cleanup before deleting this draft.",
  },
  PAYLOAD_TOO_LARGE: { status: 413, message: "Request body is too large." },
  UNSUPPORTED_MEDIA_TYPE: { status: 415, message: "Unsupported request body encoding." },
  INTERNAL_ERROR: { status: 500, message: "Unexpected server error." },
  RESOURCE_BUSY: { status: 503, message: "File processing is busy. Try again shortly." },
  DEPENDENCY_UNAVAILABLE: {
    status: 503,
    message: "A required service is temporarily unavailable.",
  },
} as const;

type ErrorCode = keyof typeof apiErrors;

export class ApiError extends Error {
  readonly code: ErrorCode;

  constructor(code: ErrorCode) {
    super(apiErrors[code].message);
    this.code = code;
  }
}

// Mount only on routes with a JSON request contract.
export const parseJsonBody = express.json({ limit: "16kb", strict: true, inflate: false });

export const notFound: RequestHandler = (_request, _response, next) =>
  next(new ApiError("NOT_FOUND"));

function getErrorCode(error: unknown): ErrorCode {
  if (error instanceof ApiError) return error.code;
  if (error && typeof error === "object" && "type" in error) {
    switch (error.type) {
      case "entity.parse.failed":
      case "request.aborted":
      case "request.size.invalid":
        return "VALIDATION_ERROR";
      case "entity.too.large":
        return "PAYLOAD_TOO_LARGE";
      case "charset.unsupported":
      case "encoding.unsupported":
        return "UNSUPPORTED_MEDIA_TYPE";
    }
  }

  return "INTERNAL_ERROR";
}

export function handleErrors(logger: Logger): ErrorRequestHandler {
  return (error: unknown, _request, response, _next) => {
    const code = getErrorCode(error);
    const { status, message } = apiErrors[code];
    const requestId = response.getHeader("X-Request-Id");
    if (status >= 500) logger.error({ event: "request_failed", requestId, code });
    if (response.headersSent) {
      response.destroy();
      return;
    }

    if (code === "RESOURCE_BUSY") response.setHeader("Retry-After", "2");
    if (status === 401) response.setHeader("WWW-Authenticate", 'Bearer realm="bulkmailer"');
    response.setHeader("Cache-Control", "no-store");
    response.status(status).json({ error: { code, message }, requestId });
  };
}
