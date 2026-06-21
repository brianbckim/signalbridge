import { Prisma, PrismaClient } from "@prisma/client";
import { createLogger } from "@signalbridge/logging";
import {
  appendNotificationEvent,
  enqueueMessageDelivery,
  enqueueWebhookDelivery,
} from "@signalbridge/domain-events";
import { makeId, nextRetryDate } from "@signalbridge/shared";
import { getEnv } from "../config/env";

const logger = createLogger("worker-reaper");

type NotificationRow = {
  id: string;
  workspace_id: string;
  attempt_count: number;
  updated_at: Date;
};

type WebhookRow = {
  id: string;
  workspace_id: string;
};

export async function runReaperOnce(prisma: PrismaClient) {
  const env = getEnv();
  const dueRetries = await prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<NotificationRow[]>`
      SELECT id, workspace_id, attempt_count, updated_at
      FROM notifications
      WHERE status = 'retry_scheduled'
        AND next_retry_at <= now()
      ORDER BY next_retry_at ASC
      LIMIT 100
      FOR UPDATE SKIP LOCKED
    `;
    for (const row of rows) {
      await tx.notification.update({ where: { id: row.id }, data: { status: "queued", next_retry_at: null } });
      await appendNotificationEvent(tx, {
        workspaceId: row.workspace_id,
        notificationId: row.id,
        type: "notification.queued",
        payload: {
          message_id: row.id,
          status: "queued",
          reason: "retry_due",
        },
      });
      await enqueueMessageDelivery(tx, row.workspace_id, row.id, "retry_due");
    }
    return rows.length;
  });

  const staleQueued = await prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<NotificationRow[]>`
      SELECT id, workspace_id, attempt_count, updated_at
      FROM notifications
      WHERE status = 'queued'
        AND updated_at < now() - interval '60 seconds'
      ORDER BY updated_at ASC
      LIMIT 100
      FOR UPDATE SKIP LOCKED
    `;
    for (const row of rows) {
      await enqueueMessageDelivery(tx, row.workspace_id, row.id, "stale_queued_reenqueue");
    }
    return rows.length;
  });

  const stuckSending = await prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<NotificationRow[]>`
      SELECT id, workspace_id, attempt_count, updated_at
      FROM notifications
      WHERE status = 'sending'
        AND updated_at < now() - interval '120 seconds'
      ORDER BY updated_at ASC
      LIMIT 100
      FOR UPDATE SKIP LOCKED
    `;
    for (const row of rows) {
      if (row.attempt_count >= env.DELIVERY_MAX_ATTEMPTS) {
        await tx.notification.update({
          where: { id: row.id },
          data: { status: "dead_lettered", failed_at: new Date(), status_reason: "sending_timeout_exhausted" }
        });
        await appendNotificationEvent(tx, {
          workspaceId: row.workspace_id,
          notificationId: row.id,
          type: "notification.dead_lettered",
          payload: {
            message_id: row.id,
            status: "dead_lettered",
            reason: "sending_timeout_exhausted",
          },
        });
      } else {
        const nextRetryAt = nextRetryDate(row.attempt_count + 1);
        await tx.notification.update({
          where: { id: row.id },
          data: { status: "retry_scheduled", next_retry_at: nextRetryAt, status_reason: "sending_timeout" }
        });
        await appendNotificationEvent(tx, {
          workspaceId: row.workspace_id,
          notificationId: row.id,
          type: "notification.retry_scheduled",
          payload: {
            message_id: row.id,
            status: "retry_scheduled",
            reason: "sending_timeout",
            next_retry_at: nextRetryAt.toISOString(),
          },
        });
      }
    }
    return rows.length;
  });

  const webhookRetries = await prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<WebhookRow[]>`
      SELECT id, workspace_id
      FROM webhook_deliveries
      WHERE status = 'retry_scheduled'
        AND next_retry_at <= now()
      ORDER BY next_retry_at ASC
      LIMIT 100
      FOR UPDATE SKIP LOCKED
    `;
    for (const row of rows) {
      await tx.webhookDelivery.update({ where: { id: row.id }, data: { status: "pending", next_retry_at: null } });
      await enqueueWebhookDelivery(tx, row.workspace_id, row.id, "webhook_retry_due");
    }
    return rows.length;
  });

  logger.info({ dueRetries, staleQueued, stuckSending, webhookRetries }, "Reaper pass complete");
  return { dueRetries, staleQueued, stuckSending, webhookRetries };
}

export async function updateHeartbeat(prisma: PrismaClient, instanceId: string, metadata: Record<string, unknown>) {
  await prisma.workerHeartbeat.upsert({
    where: { service_name_instance_id: { service_name: "worker-reaper", instance_id: instanceId } },
    update: { last_seen_at: new Date(), metadata_json: metadata as Prisma.InputJsonValue },
    create: {
      id: makeId("hb"),
      service_name: "worker-reaper",
      instance_id: instanceId,
      last_seen_at: new Date(),
      metadata_json: metadata as Prisma.InputJsonValue
    }
  });
}
