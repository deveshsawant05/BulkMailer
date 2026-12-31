import { createHash, timingSafeEqual } from "node:crypto";
import type { Express, Router } from "express";
import type { Logger } from "pino";
import { z } from "zod";
import { ApiError, parseJsonBody } from "../../middleware/errors.ts";
import { campaignAttachmentMappings, campaignFiles } from "../data/campaign-attachments.ts";
import {
  campaignSender,
  envelope,
  isActiveCommonFile,
  loadCampaign,
  loadRows,
  personalizeRecipient,
  reviewCampaign,
} from "../data/campaign-recipients.ts";
import { validateAttachmentBytes } from "../data/attachment-input.ts";
import type { AttachmentStorage } from "../data/attachment-storage.ts";
import { asOwner, type Database, type Query } from "../data/database.ts";
import { checked } from "../data/recipient-input.ts";
import type { OwnerRoute } from "../data/routes.ts";
import {
  acceptanceAttachments,
  acceptanceHtml,
  acceptanceSubject,
  type LiveApproval,
} from "./live-approval.ts";
import { unseal } from "../gmail/secrets.ts";
import { GMAIL_SCOPE, senderAddress } from "../gmail/google.ts";
import { composeGmailMessage } from "../gmail/message.ts";
import { submitGmailMessage } from "../gmail/submission.ts";
import { deliveryConnection, deliveryQueue, deliverySecret, messageId } from "./queue.ts";

import { resolveSchedule, scheduleInput } from "./schedule.ts";

const claimFields = z.object({
  claim: z.uuid(),
  campaign: z.uuid(),
  recipient: z.uuid(),
  owner_id: z.uuid(),
  sender: z.uuid(),
  purpose: z.enum(["campaign", "test"]),
  evidence: z.string().nullable(),
  test_addresses: z.array(z.string()),
  attachment_ids: z.array(z.uuid()),
  live_approval_id: z.uuid().nullable(),
});

const launchConfirmation = z.strictObject({
  evidence: z.string().regex(/^[a-f0-9]{64}$/),
  sender: z.uuid(),
  messages: z.number().int().positive(),
  addresses: z.number().int().positive(),
  acknowledged: z.literal(true),
  mode: z.enum(["synthetic", "controlled"]),
  schedule: scheduleInput.optional(),
});

export function campaignDeliveryManagementRoutes(router: Router, route: OwnerRoute) {
  router.get(
    "/delivery-notifications",
    route(async (query) => {
      const { rows } = await query("select private.list_delivery_notifications() as notifications");
      return z.object({ notifications: z.unknown() }).parse(rows[0]).notifications;
    }),
  );
  router.post(
    "/delivery-notifications",
    parseJsonBody,
    route(async (query, owner, request) => {
      const input = checked(
        z.discriminatedUnion("action", [
          z.strictObject({ action: z.literal("read"), id: z.uuid() }),
          z.strictObject({ action: z.literal("readAll") }),
          z.strictObject({ action: z.literal("unread"), id: z.uuid() }),
          z.strictObject({
            action: z.literal("email"),
            enabled: z.boolean(),
            category: z.enum([
              "campaign_finished",
              "campaign_cancelled",
              "quota_wait",
              "sender_reconnect",
              "missed_start",
              "repeated_failures",
              "uncertain_outcome",
              "attachment_expiry",
            ]),
          }),
        ]),
        request.body,
      );
      if (input.action === "email") {
        await query(
          `insert into public.user_preferences (user_id,delivery_email_notifications)
        values ($1,jsonb_build_object($2::text,$3::boolean)) on conflict (user_id)
        do update set delivery_email_notifications =
          public.user_preferences.delivery_email_notifications || excluded.delivery_email_notifications`,
          [owner, input.category, input.enabled],
        );
      } else {
        await query("select private.read_delivery_notifications($1,$2)", [
          input.action === "readAll" ? null : input.id,
          input.action !== "unread",
        ]);
      }
      return { updated: true };
    }),
  );
  router.get(
    "/campaigns/:id/delivery-time-zone",
    route(async (query, owner, request) => {
      const campaign = await loadCampaign(query, owner, checked(messageId, request.params.id));
      const { rows } = await query("select private.delivery_mailbox_capacity($1) as capacity", [
        campaign.gmail_connection_id,
      ]);
      return {
        timeZone: await accountTimeZone(query, owner),
        capacity: z.object({ capacity: z.unknown() }).parse(rows[0]).capacity,
      };
    }),
  );
  router.post(
    "/campaigns/:id/delivery-lifecycle",
    parseJsonBody,
    route(async (query, owner, request) => {
      const id = checked(messageId, request.params.id);
      const { action } = checked(
        z.strictObject({ action: z.enum(["pause", "resume", "cancel", "draft", "archive"]) }),
        request.body,
      );
      await loadCampaign(query, owner, id);
      const { rows } = await query("select private.change_delivery_lifecycle($1,$2) as changed", [
        id,
        action,
      ]);
      if (!z.object({ changed: z.boolean() }).parse(rows[0]).changed)
        throw new ApiError("DELIVERY_CONFLICT");
      return { id };
    }),
  );

  router.post(
    "/campaigns/:id/recovery-draft",
    route(async (query, owner, request) => {
      const id = checked(messageId, request.params.id);
      await loadCampaign(query, owner, id);
      const { rows } = await query("select private.recover_delivery($1) as id", [id]);
      const draft = z.object({ id: z.uuid().nullable() }).parse(rows[0]).id;
      if (!draft) throw new ApiError("DELIVERY_CONFLICT");
      return { id: draft };
    }),
  );

  router.get(
    "/campaigns/:id/delivery",
    route(async (query, _owner, request) => {
      const id = checked(messageId, request.params.id);
      const q = checked(z.string().trim().max(320), request.query.q ?? "");
      const after = checked(z.coerce.number().int().min(-1).max(10000), request.query.after ?? -1);
      const { rows } = await query("select private.delivery_progress($1,$2,$3) as progress", [
        id,
        q,
        after,
      ]);
      const { progress } = z.object({ progress: z.unknown() }).parse(rows[0]);
      if (!progress) throw new ApiError("NOT_FOUND");
      return progress;
    }),
  );
}

export function campaignDeliveryRoutes(router: Router, route: OwnerRoute, live?: LiveApproval) {
  router.post(
    "/campaigns/:id/launch",
    parseJsonBody,
    route(async (query, owner, request) => {
      const id = checked(messageId, request.params.id);
      const input = checked(launchConfirmation, request.body);
      const campaign = await loadCampaign(query, owner, id, true);
      if (campaign.status !== "DRAFT") throw new ApiError("REVIEW_STALE");
      const review = await reviewCampaign(query, owner, id);
      if (
        review.evidence !== input.evidence ||
        campaign.gmail_connection_id !== input.sender ||
        review.counts.messages !== input.messages ||
        review.counts.envelope !== input.addresses
      )
        throw new ApiError("REVIEW_STALE");
      if (review.errorCount) throw new ApiError("VALIDATION_ERROR");

      const controlled = live?.campaignId === id ? live : undefined;
      if (input.mode !== (controlled ? "controlled" : "synthetic"))
        throw new ApiError("REVIEW_STALE");
      if (controlled) {
        const [recipient] = (await loadRows(query, id)).filter((row) => row.included);
        if (
          input.messages !== 1 ||
          !recipient ||
          !matchesLive(
            await deliveryData(query, owner, id, recipient.id, input.sender, false),
            controlled,
            input.sender,
          )
        )
          throw new ApiError("VALIDATION_ERROR");
      }
      const schedule = input.schedule
        ? resolveSchedule(input.schedule, (await accountTimeZone(query, owner)) ?? "UTC")
        : undefined;
      if (input.schedule && (!schedule || controlled)) throw new ApiError("VALIDATION_ERROR");
      if (schedule && "error" in schedule && schedule.error) throw new ApiError(schedule.error);
      const grace = z.coerce
        .number()
        .int()
        .min(1)
        .max(1440)
        .parse(process.env.BULKMAILER_MISSED_START_GRACE_MINUTES ?? 15);
      const { rows } = await query(
        "select private.launch_delivery($1,$2,$3,$4,$5,$6,$7,$8) as launched",
        [
          id,
          input.sender,
          input.messages,
          input.addresses,
          controlled?.approvalId ?? null,
          schedule?.due ?? null,
          schedule?.timeZone ?? null,
          grace,
        ],
      );
      if (!z.object({ launched: z.boolean() }).parse(rows[0]).launched)
        throw new ApiError("DELIVERY_CONFLICT");
      return { id, mode: controlled ? "controlled" : "synthetic" };
    }),
  );

  router.get(
    "/campaigns/:id/test-delivery",
    route(async (query, owner, request) => {
      const id = checked(messageId, request.params.id);
      const recipient = checked(z.uuid(), request.query.recipient);
      const campaign = await loadCampaign(query, owner, id);
      if (campaign.status !== "DRAFT" || !campaign.gmail_connection_id)
        throw new ApiError("VALIDATION_ERROR");
      const destination = await testDestination(query);
      const data = await deliveryData(
        query,
        owner,
        id,
        recipient,
        campaign.gmail_connection_id,
        true,
      );
      if (!data) throw new ApiError("VALIDATION_ERROR");
      const { rows } = await query("select private.delivery_test_progress($1) as progress", [id]);
      return {
        destination,
        sender: data.sender.email,
        recipient,
        evidence: testEvidence(data, destination),
        files: data.files.map(({ id, filename, available }) => ({ id, filename, available })),
        progress: z.object({ progress: z.unknown() }).parse(rows[0]).progress,
      };
    }),
  );

  router.post(
    "/campaigns/:id/test-delivery",
    parseJsonBody,
    route(async (query, owner, request) => {
      const id = checked(messageId, request.params.id);
      const input = checked(
        z.strictObject({
          recipient: z.uuid(),
          destination: senderAddress,
          evidence: z.string().regex(/^[a-f0-9]{64}$/),
          attachments: z.boolean(),
          confirmed: z.literal(true),
        }),
        request.body,
      );
      const campaign = await loadCampaign(query, owner, id, true);
      if (campaign.status !== "DRAFT" || !campaign.gmail_connection_id)
        throw new ApiError("VALIDATION_ERROR");
      const destination = await testDestination(query);
      const data = await deliveryData(
        query,
        owner,
        id,
        input.recipient,
        campaign.gmail_connection_id,
        true,
      );
      if (
        !data ||
        destination !== input.destination ||
        testEvidence(data, destination) !== input.evidence
      )
        throw new ApiError("REVIEW_STALE");
      if (input.attachments && data.files.some((file) => !file.available))
        throw new ApiError("VALIDATION_ERROR");
      const files = input.attachments ? data.files.map(({ id }) => id) : [];
      const evidence = testEvidence(input.attachments ? data : { ...data, files: [] }, destination);
      const { rows } = await query("select private.launch_delivery_test($1,$2,$3,$4,$5,$6) as id", [
        id,
        input.recipient,
        campaign.gmail_connection_id,
        destination,
        evidence,
        files,
      ]);
      const testId = z.object({ id: z.uuid().nullable() }).parse(rows[0]).id;
      if (!testId) throw new ApiError("DELIVERY_CONFLICT");
      return { id: testId };
    }),
  );
}

async function accountTimeZone(query: Query, owner: string) {
  const { rows } = await query(
    "select timezone_override from public.user_preferences where user_id=$1",
    [owner],
  );
  return (
    z.object({ timezone_override: z.string().nullable() }).optional().parse(rows[0])
      ?.timezone_override ?? null
  );
}

export type DeliveryEnvironment = "development" | "deployed";

async function deliveryQuery(
  database: Database,
  environment: DeliveryEnvironment,
  sql: string,
  values: unknown[] = [],
) {
  const connection = await database.connect();
  let discard = false;
  try {
    await connection.query("begin");
    await connection.query("select set_config('bulkmailer.delivery_environment', $1, true)", [
      environment,
    ]);
    const { rows } = await connection.query(sql, values);
    await connection.query("commit");
    return rows;
  } catch (error) {
    try {
      await connection.query("rollback");
    } catch {
      discard = true;
    }
    throw error;
  } finally {
    connection.release(discard);
  }
}

async function testDestination(query: Query) {
  const { rows } = await query("select private.delivery_test_destination() as address");
  const row = z.object({ address: senderAddress.nullable() }).safeParse(rows[0]);
  if (!row.success || !row.data.address) throw new ApiError("FORBIDDEN");
  return row.data.address;
}

async function deliveryData(
  query: Query,
  owner: string,
  campaignId: string,
  recipientId: string,
  senderId: string,
  test: boolean,
  attachmentIds?: string[],
) {
  const campaign = await loadCampaign(query, owner, campaignId);
  if (campaign.gmail_connection_id !== senderId) return null;
  const [recipient] = await loadRows(query, campaignId, recipientId);
  const sender = await campaignSender(query, owner, senderId, campaign.sender_display_name);
  if (!recipient || (!test && !recipient.included) || sender?.status !== "connected") return null;
  const message = personalizeRecipient(campaign, recipient);
  if (!message.output || message.missing.length || message.issues.length) return null;

  const [mapping] = await campaignAttachmentMappings(query, campaignId, recipient.id);
  const files = (await campaignFiles(query, campaignId)).filter(
    (file) =>
      (isActiveCommonFile(file, "DRAFT") || mapping?.ids.includes(file.id)) &&
      (attachmentIds === undefined || attachmentIds.includes(file.id)),
  );
  const required = attachmentIds ?? mapping?.ids ?? [];
  if (required.some((id) => !files.some((file) => file.id === id))) return null;
  const { rows } = await query(
    "select id, storage_path, checksum from public.campaign_attachments where campaign_id=$1 and id=any($2::uuid[])",
    [campaignId, files.map((file) => file.id)],
  );
  const keys = z
    .array(z.object({ id: z.uuid(), storage_path: z.string(), checksum: z.string().nullable() }))
    .parse(rows);
  return { sender, message: message.output, envelope: envelope(recipient), files, keys };
}

function testEvidence(
  data: NonNullable<Awaited<ReturnType<typeof deliveryData>>>,
  destination: string,
) {
  return createHash("sha256")
    .update(
      JSON.stringify([
        data.sender,
        data.message,
        destination,
        data.files,
        data.keys
          .filter((key) => data.files.some((file) => file.id === key.id))
          .sort((left, right) => left.id.localeCompare(right.id)),
      ]),
    )
    .digest("hex");
}

function matchesLive(
  data: Awaited<ReturnType<typeof deliveryData>>,
  live: LiveApproval,
  sender: string,
) {
  return (
    !!data &&
    live.senderId === sender &&
    data.sender.email === live.from &&
    data.message.subject === acceptanceSubject &&
    data.message.html === acceptanceHtml &&
    data.files.length === acceptanceAttachments.length &&
    acceptanceAttachments.every((expected) =>
      data.files.some(
        (file) =>
          file.filename === expected.filename &&
          file.common === expected.common &&
          file.available &&
          file.mimeType === "text/plain" &&
          file.sizeBytes === Buffer.byteLength(expected.content),
      ),
    ) &&
    data.envelope.to === live.to &&
    data.envelope.cc.join(",") === live.cc.join(",") &&
    data.envelope.bcc.join(",") === live.bcc.join(",")
  );
}
async function prepare(
  database: Database,
  claim: z.infer<typeof claimFields>,
  storage?: AttachmentStorage,
  live?: LiveApproval,
) {
  const test = claim.purpose === "test";
  const data = await asOwner(database, claim.owner_id, (query) =>
    deliveryData(
      query,
      claim.owner_id,
      claim.campaign,
      claim.recipient,
      claim.sender,
      test,
      test ? claim.attachment_ids : undefined,
    ),
  );
  const destination = claim.test_addresses[0];
  if (test && (!data || !destination || testEvidence(data, destination) !== claim.evidence))
    return null;
  if (
    !data ||
    (claim.live_approval_id !== null &&
      (!live ||
        live.approvalId !== claim.live_approval_id ||
        live.campaignId !== claim.campaign ||
        !matchesLive(data, live, claim.sender)))
  )
    return null;
  const attachments = [];
  let size = 0;
  for (const file of data.files) {
    const key = data.keys.find(({ id }) => id === file.id);
    size += file.sizeBytes;
    if (!storage || !key || !file.available || !file.mimeType || size > 25_000_000) return null;
    const bytes = await storage.get(key.storage_path, file.sizeBytes);
    if (
      bytes.length !== file.sizeBytes ||
      (await validateAttachmentBytes(file.filename, bytes)) !== file.mimeType
    )
      return null;
    if (key.checksum && createHash("sha256").update(bytes).digest("hex") !== key.checksum)
      return null;
    if (claim.live_approval_id) {
      const expected = acceptanceAttachments.find(({ filename }) => filename === file.filename);
      if (!expected || !bytes.equals(Buffer.from(expected.content))) return null;
    }
    attachments.push({ id: file.id, filename: file.filename, contentType: file.mimeType, bytes });
  }
  const result = await composeGmailMessage({
    from: data.sender.email,
    displayName: claim.live_approval_id ? undefined : (data.sender.displayName ?? undefined),
    ...(test && destination ? { to: destination, cc: [], bcc: [] } : data.envelope),
    ...data.message,
    subject: test ? "[TEST] " + data.message.subject : data.message.subject,
    attachments,
  });
  return "mime" in result ? result.mime : null;
}

export function mountDeliveryExecution(
  app: Express,
  options: {
    database: Database;
    writer: Database;
    secret: string;
    environment?: DeliveryEnvironment;
    storage?: AttachmentStorage;
    logger: Logger;
    syntheticRequest?: typeof fetch;
    admitHeavyOperation?: () => () => void;
    live?: LiveApproval;
  },
) {
  const { database, writer, secret, storage, logger, environment = "development" } = options;
  const live = environment === "development" ? options.live : undefined;
  const expected = Buffer.from("Bearer " + secret);
  // Synthetic executions use an in-process response, including when controlled acceptance is configured.
  const syntheticRequest: typeof fetch =
    options.syntheticRequest ?? (async () => Response.json({ id: "synthetic-acceptance" }));
  const retryLimit = z.coerce
    .number()
    .int()
    .min(1)
    .max(3)
    .parse(process.env.BULKMAILER_DELIVERY_ATTEMPTS ?? 3);
  const firstDelay = z.coerce
    .number()
    .int()
    .min(1)
    .max(3600)
    .parse(process.env.BULKMAILER_FIRST_RETRY_SECONDS ?? 60);
  const secondDelay = z.coerce
    .number()
    .int()
    .min(1)
    .max(86400)
    .parse(process.env.BULKMAILER_SECOND_RETRY_SECONDS ?? 300);
  let active = 0;
  app.post("/api/v1/internal/delivery/:id", async (request, response) => {
    const provided = Buffer.from(request.get("Authorization") ?? "");
    if (expected.length !== provided.length || !timingSafeEqual(expected, provided))
      throw new ApiError("UNAUTHENTICATED");
    if (request.get("X-Delivery-Environment") !== environment) throw new ApiError("FORBIDDEN");
    if (active >= 2) throw new ApiError("DEPENDENCY_UNAVAILABLE");

    const id = checked(messageId, request.params.id);
    const release = options.admitHeavyOperation?.();
    active++;
    try {
      const [row] = await deliveryQuery(
        writer,
        environment,
        "select * from private.delivery_claim($1)",
        [id],
      );
      if (row) {
        const claim = claimFields.parse(row);
        const mime = await prepare(database, claim, storage, live).catch(() => {
          logger.warn({ event: "delivery_preparation_failed" });
          return null;
        });
        let token = "synthetic";
        let senderVersion: string | null = null;
        const controlled = live && claim.live_approval_id === live.approvalId ? live : undefined;
        if (mime && controlled) {
          const [credential] = await deliveryQuery(
            writer,
            environment,
            "select * from private.delivery_gmail_credential($1,$2,$3,$4,$5)",
            [id, claim.claim, controlled.approvalId, controlled.config.clientId, GMAIL_SCOPE],
          );
          const value = z
            .object({ ciphertext: z.string().nullable(), version: z.string() })
            .safeParse(credential);
          if (value.success) senderVersion = value.data.version;
          let refreshToken: string | undefined;
          if (value.success && value.data.ciphertext) {
            try {
              refreshToken = unseal(
                value.data.ciphertext,
                controlled.config.key,
                "refresh:" + claim.owner_id + ":" + controlled.config.clientId,
              );
            } catch {
              logger.warn({ event: "delivery_credential_unavailable" });
            }
          }
          const refresh = refreshToken
            ? await controlled.google.refresh(refreshToken)
            : { status: "reconnect_required" as const };
          if (refresh.status === "authorized") token = refresh.accessToken;
          else if (refresh.status === "reconnect_required" && senderVersion) {
            await deliveryQuery(
              writer,
              environment,
              "select private.delivery_gmail_reconnect($1,$2,$3)",
              [id, claim.claim, senderVersion],
            );
          }
        }
        if (!mime || (claim.live_approval_id && (!controlled || token === "synthetic"))) {
          await deliveryQuery(
            writer,
            environment,
            "select private.delivery_preparation_blocked($1,$2)",
            [id, claim.claim],
          );
        } else {
          const [authorization] = await deliveryQuery(
            writer,
            environment,
            "select private.delivery_authorize($1,$2,$3,$4) as authorized",
            [id, claim.claim, controlled?.approvalId ?? null, senderVersion],
          );
          if (z.object({ authorized: z.boolean() }).parse(authorization).authorized) {
            const result = await submitGmailMessage(
              token,
              mime,
              controlled ? fetch : syntheticRequest,
            );
            if (result.status === "reconnect_required" && controlled && senderVersion)
              await deliveryQuery(
                writer,
                environment,
                "select private.delivery_gmail_reconnect($1,$2,$3)",
                [id, claim.claim, senderVersion],
              );
            if (result.status === "retryable_rejection") {
              const [retry] = await deliveryQuery(
                writer,
                environment,
                "select private.defer_delivery_retry($1,$2,$3,$4,$5,$6) as deferred",
                [id, claim.claim, retryLimit, firstDelay, secondDelay, result.providerUntil],
              );
              if (z.object({ deferred: z.boolean() }).parse(retry).deferred) {
                response.status(204).end();
                return;
              }
            }
            const state =
              result.status === "accepted" || result.status === "uncertain"
                ? result.status
                : "failed";
            await deliveryQuery(
              writer,
              environment,
              "select private.delivery_finish($1,$2,$3,$4)",
              [
                id,
                claim.claim,
                state,
                result.status === "accepted" ? result.providerMessageId : null,
              ],
            );
          }
        }
      }
      response.status(204).end();
    } finally {
      active--;
      release?.();
    }
  });
}

export function openDelivery(env: NodeJS.ProcessEnv, writer: Database, logger: Logger) {
  if (!env.BULKMAILER_DELIVERY_MODE || env.BULKMAILER_DELIVERY_MODE === "disabled")
    return undefined;
  if (env.BULKMAILER_DELIVERY_MODE !== "synthetic") throw new Error("Unsupported delivery mode");
  const secret = deliverySecret(env.BULKMAILER_DELIVERY_INTERNAL_SECRET);
  const settings = deliveryConnection(env);
  const { environment } = settings;
  let queue: ReturnType<typeof deliveryQueue> | undefined;
  let stopping = false;
  let active: Promise<void> | undefined;
  let notificationMaintenanceDue = 0;
  async function publish() {
    if (Date.now() >= notificationMaintenanceDue) {
      notificationMaintenanceDue = Date.now() + 60_000;
      await deliveryQuery(
        writer,
        environment,
        "select private.maintain_delivery_notifications()",
      ).catch(() => {
        logger.warn({ event: "delivery_notification_maintenance_unavailable" });
      });
    }
    const batch = z
      .array(z.object({ message_id: messageId }))
      .parse(
        await deliveryQuery(
          writer,
          environment,
          "select * from private.delivery_publication_batch()",
        ),
      );
    if (!batch.length) return;
    if (!queue) {
      queue = deliveryQueue(settings);
      queue.on("error", () => logger.warn({ event: "delivery_queue_unavailable" }));
    }
    try {
      await queue.addBulk(
        batch.map(({ message_id: id }) => ({
          name: "process",
          data: { id },
          opts: { jobId: id },
        })),
      );
    } catch (error) {
      const failed = queue;
      queue = undefined;
      await failed.close();
      throw error;
    }
  }
  const timer = setInterval(() => {
    if (stopping || active) return;
    active = publish()
      .catch(() => {
        logger.warn({ event: "delivery_publication_unavailable" });
      })
      .finally(() => {
        active = undefined;
      });
  }, 2000).unref();
  return {
    secret,
    environment,
    async close() {
      stopping = true;
      clearInterval(timer);
      await active;
      await queue?.close();
    },
  };
}
