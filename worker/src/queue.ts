import { Worker, type Job } from "bullmq";
import { z } from "zod";

const name = "delivery";
const messageId = z.uuid();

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
  return new Worker(name, deliveryProcessor(origin, secret, settings.environment), {
    prefix: settings.prefix,
    connection: { ...settings.connection, maxRetriesPerRequest: null },
    concurrency: settings.concurrency,
  });
}

export function deliveryProcessor(
  origin: string,
  secret: string,
  environment: "development" | "deployed" = "development",
) {
  const url = new URL("/api/v1/internal/delivery/", origin);
  return async (job: Pick<Job<unknown>, "name" | "id" | "data">) => {
    const { id } = z.strictObject({ id: messageId }).parse(job.data);
    if (job.name !== "process" || job.id !== id) throw new Error("Invalid delivery job");
    const response = await fetch(new URL(id, url), {
      method: "POST",
      headers: { Authorization: "Bearer " + secret, "X-Delivery-Environment": environment },
      redirect: "error",
      signal: AbortSignal.timeout(90_000),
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
