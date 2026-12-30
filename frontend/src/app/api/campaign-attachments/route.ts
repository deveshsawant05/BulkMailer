import { z } from "zod";
import { isAuthRequestOrigin } from "@/lib/auth/config";
import { getBackendIdentity, persistenceFetch } from "@/lib/backend/client";

const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
const limit = 10_000_000;
const uuid = z.uuid();
let pending = 0;

function attachmentPath(request: Request) {
  const params = new URL(request.url).searchParams;
  return `campaigns/${uuid.parse(params.get("campaign"))}/attachments`;
}

function failure(error: unknown) {
  const message =
    error instanceof z.ZodError
      ? "Invalid request."
      : error instanceof Error
        ? error.message
        : "Attachment service unavailable.";
  return Response.json(
    { error: message },
    {
      status:
        message === "Sign in to continue."
          ? 401
          : message === "The requested item was not found."
            ? 404
            : 400,
      headers,
    },
  );
}

export async function POST(request: Request) {
  if (!isAuthRequestOrigin(request.headers.get("origin"))) {
    return Response.json({ error: "Invalid origin." }, { status: 403, headers });
  }
  if (pending >= 3) return Response.json({ error: "Try again shortly." }, { status: 503, headers });
  pending++;
  try {
    const path = attachmentPath(request);
    const identity = await getBackendIdentity();
    if (identity.status !== "authenticated") {
      await request.body?.cancel();
      const status =
        identity.status === "unauthenticated" ? 401 : identity.status === "forbidden" ? 403 : 503;
      return Response.json(
        { error: "A verified session is required to upload." },
        { status, headers },
      );
    }
    const metadata = request.headers.get("X-Attachment-Metadata");
    if (
      !metadata ||
      metadata.length > 6500 ||
      !request.body ||
      request.headers.get("content-type") !== "application/octet-stream"
    )
      throw new Error("Invalid upload.");
    const reader = request.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) {
        await reader.cancel();
        return Response.json(
          { error: "Each file must be 10 MB or less." },
          { status: 413, headers },
        );
      }
      chunks.push(value);
    }
    const response = await persistenceFetch(path, "POST", Buffer.concat(chunks, total), metadata);
    return new Response(response.body, {
      status: response.status,
      headers: { ...headers, "Content-Type": "application/json" },
    });
  } catch (error) {
    return failure(error);
  } finally {
    pending--;
  }
}

export async function GET(request: Request) {
  try {
    const params = new URL(request.url).searchParams;
    const file = uuid.parse(params.get("file"));
    const preview = params.get("preview") === "1" ? "?preview=1" : "";
    const response = await persistenceFetch(
      `${attachmentPath(request)}/${file}/content${preview}`,
      "GET",
    );
    const disposition = response.headers.get("Content-Disposition");
    return new Response(response.body, {
      headers: {
        ...headers,
        "Content-Type": response.headers.get("Content-Type") ?? "application/octet-stream",
        "Content-Security-Policy": "default-src 'none'; sandbox",
        "Referrer-Policy": "no-referrer",
        ...(disposition ? { "Content-Disposition": disposition } : {}),
      },
    });
  } catch (error) {
    return failure(error);
  }
}
