import { randomUUID } from "node:crypto";
import { createLogger } from "@signalbridge/logging";
import { OutboxPublisher } from "./publisher/index";
import { startTracing, stopTracing } from "./observability/tracing";

startTracing("signalbridge-worker-outbox");

const logger = createLogger("worker-outbox");
const publisher = new OutboxPublisher();
const instanceId = randomUUID();

let closing = false;

async function tick() {
  if (closing) return;
  try {
    const count = await publisher.publishBatch();
    await publisher.heartbeat(instanceId);
    if (count > 0) logger.info({ count }, "Published outbox events");
  } catch (error) {
    logger.error({ err: error }, "Outbox publisher tick failed");
  }
}

const interval = setInterval(() => void tick(), 1000);
void tick();

async function shutdown() {
  closing = true;
  clearInterval(interval);
  await publisher.close();
  await stopTracing();
  process.exit(0);
}

process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());
