import { randomUUID } from "node:crypto";
import { Worker } from "bullmq";
import Redis from "ioredis";
import { PrismaClient } from "@prisma/client";
import { createLogger } from "@signalbridge/logging";
import { counters } from "@signalbridge/metrics";
import { QUEUES, makeId } from "@signalbridge/shared";
import { getEnv } from "./config/env";
import { dispatchWebhook, type WebhookJobData } from "./dispatcher/index";
import { startTracing, stopTracing } from "./observability/tracing";

startTracing("signalbridge-worker-webhooks");

const env = getEnv();
const logger = createLogger("worker-webhooks");
const prisma = new PrismaClient();
const connection = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null });
const instanceId = randomUUID();

const worker = new Worker<WebhookJobData>(
  QUEUES.webhookDelivery,
  async (job) => {
    const result = await dispatchWebhook(prisma, job.data);
    counters.queueJobsProcessed.inc({ queue: QUEUES.webhookDelivery });
    return result;
  },
  { connection: connection as never, concurrency: 10 },
);

worker.on("failed", (job, error) => {
  counters.queueJobsFailed.inc({ queue: QUEUES.webhookDelivery });
  logger.error({ err: error, job_id: job?.id }, "Webhook job failed");
});

async function publishHeartbeat() {
  try {
    await prisma.workerHeartbeat.upsert({
      where: {
        service_name_instance_id: {
          service_name: "worker-webhooks",
          instance_id: instanceId,
        },
      },
      update: { last_seen_at: new Date(), metadata_json: { concurrency: 10 } },
      create: {
        id: makeId("hb"),
        service_name: "worker-webhooks",
        instance_id: instanceId,
        last_seen_at: new Date(),
        metadata_json: { concurrency: 10 },
      },
    });
  } catch (error) {
    logger.error({ err: error }, "Worker heartbeat failed");
  }
}

const heartbeat = setInterval(() => {
  void publishHeartbeat();
}, 5000);
void publishHeartbeat();

async function shutdown() {
  clearInterval(heartbeat);
  await worker.close();
  await connection.quit();
  await prisma.$disconnect();
  await stopTracing();
  process.exit(0);
}

process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());
