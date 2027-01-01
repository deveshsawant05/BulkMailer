import { deliveryConnection, deliverySecret, deliveryWorker } from "./queue.ts";

try {
  const settings = deliveryConnection(process.env);
  const hostname = settings.environment === "deployed" ? "backend" : "127.0.0.1";
  const origin = new URL(
    process.env.BULKMAILER_DELIVERY_BACKEND_ORIGIN ?? "http://" + hostname + ":4000",
  );
  if (
    origin.protocol !== "http:" ||
    origin.hostname !== hostname ||
    (settings.environment === "deployed" && origin.port !== "4000") ||
    origin.href !== origin.origin + "/"
  )
    throw new Error("Invalid worker origin");
  const { worker, shutdown } = deliveryWorker(
    settings,
    origin.origin,
    deliverySecret(process.env.BULKMAILER_DELIVERY_INTERNAL_SECRET),
  );
  worker.on("error", () => console.error("Delivery worker Redis error"));
  worker.on("failed", () => console.error("Delivery job failed"));
  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());
} catch {
  console.error("Delivery worker configuration rejected");
  process.exitCode = 1;
}
