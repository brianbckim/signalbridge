import { randomUUID } from "node:crypto";
import { Worker } from "bullmq";
import Redis from "ioredis";
import { PrismaClient } from "@prisma/client";
import { createLogger } from "@signalbridge/logging";
import { counters } from "@signalbridge/metrics";
import { QUEUES, makeId } from "@signalbridge/shared";
import { getEnv } from "./config/env";
import { processDeliveryJob, type DeliveryJobData } from "./consumers/delivery";
import { startTracing, stopTracing } from "./observability/tracing";

startTracing("signalbridge-worker-delivery");

const env = getEnv();
const logger = createLogger("worker-delivery");
const prisma = new PrismaClient();
const connection = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null });
const instanceId = randomUUID();

const worker = new Worker<DeliveryJobData>(
  QUEUES.messageDelivery,
  async (job) => {
    const result = await processDeliveryJob(prisma, job.data);
    counters.queueJobsProcessed.inc({ queue: QUEUES.messageDelivery });
    return result;
  },
  { connection: connection as never, concurrency: 5 },
);

worker.on("failed", (job, error) => {
  counters.queueJobsFailed.inc({ queue: QUEUES.messageDelivery });
  logger.error({ err: error, job_id: job?.id }, "Delivery job failed");
});

async function publishHeartbeat() {
  try {
    await prisma.workerHeartbeat.upsert({
      where: {
        service_name_instance_id: {
          service_name: "worker-delivery",
          instance_id: instanceId,
        },
      },
      update: { last_seen_at: new Date(), metadata_json: { concurrency: 5 } },
      create: {
        id: makeId("hb"),
        service_name: "worker-delivery",
        instance_id: instanceId,
        last_seen_at: new Date(),
        metadata_json: { concurrency: 5 },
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
