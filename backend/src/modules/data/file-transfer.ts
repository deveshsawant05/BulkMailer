import { createHash, randomBytes } from "node:crypto";
import type { Request, Response, Router } from "express";
import { z } from "zod";
import { ApiError } from "../../middleware/errors.ts";
import { asOwner, type Database, type Query } from "./database.ts";

const tokenFormat = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const hash = (token: string) => createHash("sha256").update(token).digest("hex");

export function readFileTransferOrigin(value: string | undefined) {
  if (!value) return;
  const url = URL.parse(value);
  if (!url || url.protocol !== "https:" || url.origin !== value) {
    throw new Error("Invalid file transfer origin");
  }
  return url.origin;
}

export function registerTransferPreflight(
  router: Router,
  path: string,
  origin: string | undefined,
  method: "GET" | "POST",
) {
  if (!origin) return;
  router.options(path, (request, response) => {
    verifyOrigin(request, response, origin);
    if (request.get("Access-Control-Request-Method") !== method) throw new ApiError("FORBIDDEN");
    response.set("Access-Control-Allow-Methods", method);
    response.set("Access-Control-Allow-Headers", "Content-Type, X-File-Transfer");
    response.status(204).end();
  });
}

function verifyOrigin(request: Request, response: Response, origin: string | undefined) {
  if (!origin || request.get("Origin") !== origin) throw new ApiError("FORBIDDEN");
  response.vary("Origin");
  response.set("Access-Control-Allow-Origin", origin);
  response.set("Cache-Control", "private, no-store");
}

export async function issueFileTransfer(
  query: Query,
  user: string,
  scope: string,
  payload: unknown,
) {
  await query("select pg_advisory_xact_lock(hashtextextended($1,12))", [user]);
  await query(
    "delete from private.file_transfer_grants where user_id=$1 and expires_at <= clock_timestamp()",
    [user],
  );
  const token = randomBytes(32).toString("base64url");
  const { rowCount } = await query(
    `insert into private.file_transfer_grants (token_hash,user_id,scope,payload)
     select $1,$2,$3,$4::jsonb where
     (select count(*) from private.file_transfer_grants where user_id=$2) < 20`,
    [hash(token), user, scope, JSON.stringify(payload)],
  );
  if (rowCount !== 1) throw new ApiError("DEPENDENCY_UNAVAILABLE");
  return { grant: user + "." + token };
}

export async function readFileTransfer(
  database: Database,
  request: Request,
  response: Response,
  origin: string | undefined,
  scope: string,
) {
  const supplied = request.get("X-File-Transfer");
  if (!supplied) {
    if (origin && request.get("Origin")) throw new ApiError("UNAUTHENTICATED");
    return;
  }
  verifyOrigin(request, response, origin);
  const parts = z.tuple([z.uuid(), tokenFormat]).safeParse(supplied.split("."));
  if (!parts.success) throw new ApiError("UNAUTHENTICATED");
  const [owner, token] = parts.data;
  const values = [hash(token), owner, scope];
  const predicate = "token_hash=$1 and user_id=$2 and scope=$3 and expires_at > clock_timestamp()";
  const payload = await asOwner(database, owner, async (query) => {
    const { rows } = await query(
      "select payload from private.file_transfer_grants where " + predicate,
      values,
    );
    if (!rows.length) throw new ApiError("UNAUTHENTICATED");
    return z.object({ payload: z.unknown() }).parse(rows[0]).payload;
  });
  return {
    owner,
    payload,
    async consume(query: Query) {
      const { rowCount } = await query(
        "delete from private.file_transfer_grants where " + predicate,
        values,
      );
      if (rowCount !== 1) throw new ApiError("UNAUTHENTICATED");
    },
  };
}

export function checkTransferSize(request: Request, size: number, maximum: number) {
  const declared = request.get("Content-Length");
  if (!declared || !/^\d+$/.test(declared)) throw new ApiError("VALIDATION_ERROR");
  if (Number(declared) > maximum || Number(declared) > size)
    throw new ApiError("PAYLOAD_TOO_LARGE");
  if (Number(declared) !== size) throw new ApiError("VALIDATION_ERROR");
}
