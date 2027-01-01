import { Worker, type Job } from "bullmq";
import { z } from "zod";

const name = "delivery";
const messageId = z.uuid();
const requestTimeoutMs = 90_000;
const idleShutdownMs = 3_000;
const activeShutdownMs = requestTimeoutMs + 2_000;

export function deliveryConnection(env: NodeJS.ProcessEnv) {
  const environment = z
    .enum(["development", "deployed"])
    .parse(env.BULKMAILER_DELIVERY_ENVIRONMENT);
  const deployed = environment === "deployed";
  if (deployed !== (env.NODE_ENV === "production")) {
    throw new Error("Delivery environment must match the runtime");
  }
  const port = z.coerce
    .number()
    .int()
    .min(1024)
    .max(65535)
    .parse(deployed ? 6379 : (env.BULKMAILER_REDIS_TUNNEL_PORT ?? 16379));
  const prefix = z
    .string()
    .regex(deployed ? /^bulkmailer-deployed-[a-z0-9-]{1,32}$/ : /^bulkmailer-dev-[a-z0-9-]{1,32}$/)
    .parse(env.BULKMAILER_DELIVERY_NAMESPACE ?? (deployed ? undefined : "bulkmailer-dev-main"));
  const password = deliverySecret(env.BULKMAILER_REDIS_PASSWORD);
  return {
    environment,
    prefix,
    concurrency: z.coerce
      .number()
      .int()
      .min(1)
      .max(2)
      .parse(env.BULKMAILER_DELIVERY_CONCURRENCY ?? 1),
    connection: {
      host: deployed ? "redis" : "127.0.0.1",
      port,
      username: deployed ? "delivery-deployed" : "delivery-dev",
      password,
      connectTimeout: 2000,
    },
  };
}
export function deliveryWorker(
  settings: ReturnType<typeof deliveryConnection>,
  origin: string,
  secret: string,
) {
  let stopping = false;
  let activeRequests = 0;
  const requestAbort = new AbortController();
  const processJob = deliveryProcessor(origin, secret, settings.environment, requestAbort.signal);
  const worker = new Worker(
    name,
    async (job) => {
      if (stopping) throw new Error("Delivery worker is stopping");
      activeRequests++;
      try {
        await processJob(job);
      } finally {
        activeRequests--;
      }
    },
    {
      prefix: settings.prefix,
      connection: {
        ...settings.connection,
        maxRetriesPerRequest: null,
        // Preserve BullMQ's default backoff until explicit shutdown.
        retryStrategy: (attempt) =>
          stopping ? null : Math.max(Math.min(Math.exp(attempt), 20_000), 1_000),
      },
      concurrency: settings.concurrency,
    },
  );

  return {
    worker,
    async shutdown() {
      if (stopping) return;
      stopping = true;
      const deadline = setTimeout(
        () => void disconnect(),
        activeRequests ? activeShutdownMs : idleShutdownMs,
      );

      async function disconnect() {
        clearTimeout(deadline);
        if (requestAbort.signal.aborted) return;
        process.exitCode = 1;
        // A local abort does not establish whether Express submitted the message.
        requestAbort.abort();
        // BullMQ can still be waiting for its startup or stalled-check loop.
        const exitTimer = setTimeout(() => process.exit(1), 1_000);
        try {
          await worker.disconnect();
        } catch {
          console.error("Delivery worker Redis disconnect failed");
        } finally {
          exitTimer.unref();
        }
      }

      try {
        await worker.close();
      } catch {
        await disconnect();
      } finally {
        clearTimeout(deadline);
      }
    },
  };
}

export function deliveryProcessor(
  origin: string,
  secret: string,
  environment: "development" | "deployed" = "development",
  shutdownSignal?: AbortSignal,
) {
  const url = new URL("/api/v1/internal/delivery/", origin);
  return async (job: Pick<Job<unknown>, "name" | "id" | "data">) => {
    const { id } = z.strictObject({ id: messageId }).parse(job.data);
    if (job.name !== "process" || job.id !== id) throw new Error("Invalid delivery job");
    const timeout = AbortSignal.timeout(requestTimeoutMs);
    const response = await fetch(new URL(id, url), {
      method: "POST",
      headers: { Authorization: "Bearer " + secret, "X-Delivery-Environment": environment },
      redirect: "error",
      signal: shutdownSignal ? AbortSignal.any([timeout, shutdownSignal]) : timeout,
    });
    if (response.status !== 204) throw new Error("Delivery operation unavailable");
  };
}

export function deliverySecret(value: string | undefined) {
  return z
    .string()
    .regex(/^[a-zA-Z0-9_-]{43,128}$/)
    .parse(value);
}
