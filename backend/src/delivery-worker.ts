import { deliveryConnection, deliverySecret, deliveryWorker } from "./modules/delivery/queue.ts";

try {
  const origin = new URL(process.env.BULKMAILER_DELIVERY_BACKEND_ORIGIN ?? "http://127.0.0.1:4000");
  if (
    origin.protocol !== "http:" ||
    origin.hostname !== "127.0.0.1" ||
    origin.href !== origin.origin + "/"
  )
    throw new Error("Invalid worker origin");
  const worker = deliveryWorker(
    deliveryConnection(process.env),
    origin.origin,
    deliverySecret(process.env.BULKMAILER_DELIVERY_INTERNAL_SECRET),
  );
  worker.on("error", () => console.error("Delivery worker Redis error"));
  worker.on("failed", () => console.error("Delivery job failed"));
  async function shutdown() {
    try {
      await worker.close();
    } catch {
      process.exitCode = 1;
    }
  }
  process.once("SIGINT", () => void shutdown());
  process.once("SIGTERM", () => void shutdown());
} catch {
  console.error("Delivery worker configuration rejected");
  process.exitCode = 1;
}
