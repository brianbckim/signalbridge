import { Queue } from "bullmq";
import Redis from "ioredis";
import { PrismaClient } from "@prisma/client";
import { createLogger } from "@signalbridge/logging";
import { counters, gauges } from "@signalbridge/metrics";
import { makeId } from "@signalbridge/shared";
import { getEnv } from "../config/env";

export type OutboxRow = {
  id: string;
  workspace_id: string;
  event_type: string;
  queue_name: string;
  payload_json: unknown;
};

export class OutboxPublisher {
  private readonly prisma = new PrismaClient();
  private readonly redis: Redis;
  private readonly queues = new Map<string, Queue>();
  private readonly logger = createLogger("worker-outbox");

  constructor() {
    const env = getEnv();
    this.redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null });
  }

  private queue(name: string) {
    const existing = this.queues.get(name);
    if (existing) return existing;
    const queue = new Queue(name, { connection: this.redis as never });
    this.queues.set(name, queue);
    return queue;
  }

  async publishBatch(limit = 50): Promise<number> {
    const rows = await this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<OutboxRow[]>`
        SELECT id, workspace_id, event_type, queue_name, payload_json
        FROM outbox_events
        WHERE status = 'pending'
          AND (locked_until IS NULL OR locked_until < now())
        ORDER BY created_at ASC
        LIMIT ${limit}
        FOR UPDATE SKIP LOCKED
      `;
      for (const row of locked) {
        await tx.outboxEvent.update({
          where: { id: row.id },
          data: { locked_until: new Date(Date.now() + 30_000), attempts: { increment: 1 } }
        });
      }
      return locked;
    });

    gauges.outboxPending.set(await this.prisma.outboxEvent.count({ where: { status: "pending" } }));

    for (const row of rows) {
      try {
        await this.queue(row.queue_name).add(row.event_type, row.payload_json as object, {
          jobId: row.id,
          removeOnComplete: 1000,
          removeOnFail: 1000
        });
        await this.prisma.outboxEvent.update({
          where: { id: row.id },
          data: { status: "published", published_at: new Date(), locked_until: null }
        });
      } catch (error) {
        counters.outboxPublishFailures.inc();
        this.logger.error({ err: error, outbox_id: row.id, queue_name: row.queue_name }, "Failed to publish outbox event");
        const current = await this.prisma.outboxEvent.findUnique({ where: { id: row.id } });
        await this.prisma.outboxEvent.update({
          where: { id: row.id },
          data: {
            status: current && current.attempts >= 10 ? "failed" : "pending",
            locked_until: null
          }
        });
      }
    }
    return rows.length;
  }

  async heartbeat(instanceId: string) {
    await this.prisma.workerHeartbeat.upsert({
      where: { service_name_instance_id: { service_name: "worker-outbox", instance_id: instanceId } },
      update: { last_seen_at: new Date(), metadata_json: { queues: [...this.queues.keys()] } },
      create: {
        id: makeId("hb"),
        service_name: "worker-outbox",
        instance_id: instanceId,
        last_seen_at: new Date(),
        metadata_json: {}
      }
    });
  }

  async close() {
    await Promise.all([...this.queues.values()].map((queue) => queue.close()));
    await this.redis.quit();
    await this.prisma.$disconnect();
  }
}
