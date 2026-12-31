import { Queue } from "bullmq";
import { z } from "zod";

const name = "delivery";
export const messageId = z.uuid();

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
    connection: {
      host: deployed ? "redis" : "127.0.0.1",
      port,
      username: deployed ? "delivery-deployed" : "delivery-dev",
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

export function deliverySecret(value: string | undefined) {
  return z
    .string()
    .regex(/^[a-zA-Z0-9_-]{43,128}$/)
    .parse(value);
}
