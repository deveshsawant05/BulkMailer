import { Queue, Worker } from "bullmq";
import { z } from "zod";

const name = "delivery";
export const messageId = z.uuid();

export function deliveryConnection(env: NodeJS.ProcessEnv) {
  if (env.NODE_ENV === "production" || env.BULKMAILER_DELIVERY_ENVIRONMENT !== "development") {
    throw new Error("Development delivery environment required");
  }
  const port = z.coerce
    .number()
    .int()
    .min(1024)
    .max(65535)
    .parse(env.BULKMAILER_REDIS_TUNNEL_PORT ?? 16379);
  const prefix = z
    .string()
    .regex(/^bulkmailer-dev-[a-z0-9-]{1,32}$/)
    .parse(env.BULKMAILER_DELIVERY_NAMESPACE ?? "bulkmailer-dev-main");
  const password = deliverySecret(env.BULKMAILER_REDIS_PASSWORD);
  return {
    prefix,
    concurrency: z.coerce
      .number()
      .int()
      .min(1)
      .max(2)
      .parse(env.BULKMAILER_DELIVERY_CONCURRENCY ?? 1),
    connection: {
      host: "127.0.0.1",
      port,
      username: "delivery-dev",
      password,
      connectTimeout: 2000,
    },
  };
}
export function deliveryQueue(settings: ReturnType<typeof deliveryConnection>) {
  return new Queue(name, {
    prefix: settings.prefix,
    connection: {
      ...settings.connection,
      enableOfflineQueue: false,
      maxRetriesPerRequest: 0,
      retryStrategy: () => null,
      commandTimeout: 5000,
    },
    defaultJobOptions: { removeOnComplete: true, removeOnFail: true },
  });
}

export function deliveryWorker(
  settings: ReturnType<typeof deliveryConnection>,
  origin: string,
  secret: string,
) {
  const url = new URL("/api/v1/internal/delivery/", origin);
  return new Worker(
    name,
    async (job) => {
      const { id } = z.strictObject({ id: messageId }).parse(job.data);
      if (job.name !== "process" || job.id !== id) throw new Error("Invalid delivery job");
      const response = await fetch(new URL(id, url), {
        method: "POST",
        headers: { Authorization: "Bearer " + secret, "X-Delivery-Environment": "development" },
        redirect: "error",
        signal: AbortSignal.timeout(90_000),
      });
      if (response.status !== 204) throw new Error("Delivery operation unavailable");
    },
    {
      prefix: settings.prefix,
      connection: { ...settings.connection, maxRetriesPerRequest: null },
      concurrency: settings.concurrency,
    },
  );
}

export function deliverySecret(value: string | undefined) {
  return z
    .string()
    .regex(/^[a-zA-Z0-9_-]{43,128}$/)
    .parse(value);
}
