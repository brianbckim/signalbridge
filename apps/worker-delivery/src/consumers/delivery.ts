import { PrismaClient, type Notification, type Prisma, type ProviderEvent } from "@prisma/client";
import { createLogger } from "@signalbridge/logging";
import { counters, histograms } from "@signalbridge/metrics";
import { appendNotificationEvent } from "@signalbridge/domain-events";
import {
  canTransition,
  decryptString,
  isTerminal,
  makeId,
  nextStatusForProviderEvent,
  type NotificationStatus,
  type ProviderSendResult
} from "@signalbridge/shared";
import { getEnv } from "../config/env";
import { sendWithProviderSimulator } from "../providers/simulator";
import { calculateNextRetry } from "../retry/policy";

export type DeliveryJobData = {
  notificationId: string;
  workspaceId: string;
};

const logger = createLogger("worker-delivery");

export async function processDeliveryJob(prisma: PrismaClient, data: DeliveryJobData) {
  const env = getEnv();
  const notification = await prisma.notification.findFirst({
    where: { id: data.notificationId, workspace_id: data.workspaceId }
  });
  if (!notification || isTerminal(notification.status as NotificationStatus)) return { ignored: true };
  if (notification.status === "sending" && Date.now() - notification.updated_at.getTime() < 30_000) {
    return { ignored: true, reason: "recently_sending" };
  }

  const attemptContext = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`
      SELECT id FROM notifications
      WHERE id = ${notification.id}
      FOR UPDATE
    `;
    const fresh = await tx.notification.findUniqueOrThrow({ where: { id: notification.id } });
    if (fresh.status === "retry_scheduled" && canTransition("retry_scheduled", "queued")) {
      await tx.notification.update({ where: { id: fresh.id }, data: { status: "queued", next_retry_at: null } });
      await appendNotificationEvent(tx, {
        workspaceId: fresh.workspace_id,
        notificationId: fresh.id,
        type: "notification.queued",
        payload: { message_id: fresh.id, status: "queued", reason: "retry_due" }
      });
    }
    if (!canTransition(fresh.status as NotificationStatus, "sending") && fresh.status !== "retry_scheduled") {
      return null;
    }
    const attemptNumber = fresh.attempt_count + 1;
    const created = await tx.deliveryAttempt.create({
      data: {
        id: makeId("att"),
        workspace_id: fresh.workspace_id,
        notification_id: fresh.id,
        attempt_number: attemptNumber,
        provider: "simulator",
        status: "started",
        started_at: new Date()
      }
    });
    await tx.notification.update({
      where: { id: fresh.id },
      data: { status: "sending", provider: "simulator", attempt_count: attemptNumber }
    });
    await appendNotificationEvent(tx, {
      workspaceId: fresh.workspace_id,
      notificationId: fresh.id,
      type: "notification.sending",
      payload: { message_id: fresh.id, status: "sending", attempt_number: attemptNumber }
    });
    return { attempt: created, notification: fresh, attemptNumber };
  });

  if (!attemptContext) return { ignored: true, reason: "not_sendable" };

  const sendStarted = process.hrtime.bigint();
  const providerResult = await sendWithProviderSimulator({
    to: decryptString(attemptContext.notification.recipient_encrypted, env.ENCRYPTION_KEY_BASE64),
    subject: attemptContext.notification.rendered_subject,
    body: attemptContext.notification.rendered_body,
    metadata: attemptContext.notification.metadata_json as Record<string, unknown>,
    idempotencyKey: notification.id
  });
  histograms.deliveryAttemptDuration.observe(Number(process.hrtime.bigint() - sendStarted) / 1_000_000_000);
  counters.deliveryAttempts.inc();

  if (providerResult.ok) {
    await handleProviderSuccess(prisma, notification.id, attemptContext.attempt.id, attemptContext.attemptNumber, providerResult);
    return { ok: true };
  }
  await handleProviderFailure(prisma, notification.id, attemptContext.attempt.id, attemptContext.attemptNumber, providerResult);
  return { ok: false, errorClass: providerResult.errorClass };
}

async function handleProviderSuccess(
  prisma: PrismaClient,
  notificationId: string,
  attemptId: string,
  attemptNumber: number,
  result: Extract<ProviderSendResult, { ok: true }>
) {
  await prisma.$transaction(async (tx) => {
    const current = await tx.notification.findUniqueOrThrow({ where: { id: notificationId } });
    await tx.deliveryAttempt.update({
      where: { id: attemptId },
      data: {
        status: "succeeded",
        provider_message_id: result.providerMessageId,
        completed_at: new Date()
      }
    });
    const status = result.deliveredImmediately ? "delivered" : "sent";
    await tx.notification.update({
      where: { id: current.id },
      data: {
        status,
        provider_message_id: result.providerMessageId,
        first_sent_at: current.first_sent_at ?? new Date(),
        delivered_at: result.deliveredImmediately ? new Date() : null,
        status_reason: null
      }
    });
    await appendNotificationEvent(tx, {
      workspaceId: current.workspace_id,
      notificationId: current.id,
      type: "notification.sent",
      payload: {
        message_id: current.id,
        status: "sent",
        attempt_number: attemptNumber,
        provider_message_id: result.providerMessageId
      }
    });
    if (result.deliveredImmediately) {
      await appendNotificationEvent(tx, {
        workspaceId: current.workspace_id,
        notificationId: current.id,
        type: "notification.delivered",
        payload: {
          message_id: current.id,
          status: "delivered",
          attempt_number: attemptNumber,
          provider_message_id: result.providerMessageId
        }
      });
      counters.notificationsDelivered.inc();
    }
    await applyUnmappedProviderEvents(tx, current.id, result.providerMessageId);
  });
}

async function applyUnmappedProviderEvents(tx: Prisma.TransactionClient, notificationId: string, providerMessageId: string) {
  const events = await tx.providerEvent.findMany({
    where: { provider: "simulator", provider_message_id: providerMessageId, notification_id: null },
    orderBy: { received_at: "asc" }
  });
  if (events.length === 0) return;
  let current = await tx.notification.findUniqueOrThrow({ where: { id: notificationId } });
  for (const event of events) {
    await tx.providerEvent.update({ where: { id: event.id }, data: { notification_id: notificationId } });
    current = await applyProviderEventProjection(tx, current, event);
  }
}

async function applyProviderEventProjection(
  tx: Prisma.TransactionClient,
  notification: Notification,
  event: ProviderEvent
): Promise<Notification> {
  const providerType = providerEventType(event);
  const projection = nextStatusForProviderEvent(notification.status as NotificationStatus, providerType);
  let current = notification;
  if (projection.status) {
    const data =
      projection.status === "delivered"
        ? { status: projection.status, delivered_at: new Date(), status_reason: null }
        : { status: projection.status, failed_at: new Date(), status_reason: `provider:${providerType}` };
    current = await tx.notification.update({ where: { id: notification.id }, data });
    if (projection.status === "delivered") counters.notificationsDelivered.inc();
    if (projection.status === "failed") counters.notificationsFailed.inc();
  }
  await appendNotificationEvent(tx, {
    workspaceId: notification.workspace_id,
    notificationId: notification.id,
    type: projection.eventType,
    payload: {
      message_id: notification.id,
      status: projection.status ?? current.status,
      provider_message_id: event.provider_message_id,
      provider_event_id: event.provider_event_id,
      provider_type: providerType,
      late: projection.late,
      payload: event.payload_json
    }
  });
  if (providerType === "bounced") {
    await tx.suppression.upsert({
      where: {
        workspace_id_channel_address_hash: {
          workspace_id: notification.workspace_id,
          channel: notification.channel,
          address_hash: notification.recipient_hash
        }
      },
      update: { reason: "bounce", source: "provider" },
      create: {
        id: makeId("sup"),
        workspace_id: notification.workspace_id,
        channel: notification.channel,
        address_hash: notification.recipient_hash,
        reason: "bounce",
        source: "provider"
      }
    });
  }
  return current;
}

function providerEventType(event: ProviderEvent) {
  if (event.event_type === "delivered" || event.event_type === "bounced" || event.event_type === "provider_accepted") {
    return event.event_type;
  }
  return "provider_accepted";
}

async function handleProviderFailure(
  prisma: PrismaClient,
  notificationId: string,
  attemptId: string,
  attemptNumber: number,
  result: Extract<ProviderSendResult, { ok: false }>
) {
  const env = getEnv();
  const retryable = ["transient", "rate_limited", "timeout", "unknown"].includes(result.errorClass);
  const exhausted = attemptNumber >= env.DELIVERY_MAX_ATTEMPTS;
  await prisma.$transaction(async (tx) => {
    const current = await tx.notification.findUniqueOrThrow({ where: { id: notificationId } });
    if (retryable && !exhausted) {
      const nextRetryAt = calculateNextRetry(attemptNumber + 1, result.retryAfterSeconds);
      await tx.deliveryAttempt.update({
        where: { id: attemptId },
        data: {
          status: "retry_scheduled",
          error_class: result.errorClass,
          error_code: result.errorCode,
          error_message: result.message,
          completed_at: new Date(),
          next_retry_at: nextRetryAt
        }
      });
      await tx.notification.update({
        where: { id: current.id },
        data: { status: "retry_scheduled", status_reason: result.message, next_retry_at: nextRetryAt }
      });
      await appendNotificationEvent(tx, {
        workspaceId: current.workspace_id,
        notificationId: current.id,
        type: "notification.retry_scheduled",
        payload: {
          message_id: current.id,
          status: "retry_scheduled",
          attempt_number: attemptNumber,
          next_retry_at: nextRetryAt.toISOString(),
          error_class: result.errorClass,
          error_code: result.errorCode
        }
      });
      counters.deliveryRetriesScheduled.inc();
      return;
    }

    const finalStatus = retryable && exhausted ? "dead_lettered" : "failed";
    const statusReason =
      finalStatus === "dead_lettered"
        ? `retry budget exhausted: ${result.message}`
        : result.message;
    await tx.deliveryAttempt.update({
      where: { id: attemptId },
      data: {
        status: finalStatus === "dead_lettered" ? "dead_lettered" : "failed",
        error_class: result.errorClass,
        error_code: result.errorCode,
        error_message: result.message,
        completed_at: new Date()
      }
    });
    await tx.notification.update({
      where: { id: current.id },
      data: {
        status: finalStatus,
        status_reason: statusReason,
        failed_at: new Date()
      }
    });
    await appendNotificationEvent(tx, {
      workspaceId: current.workspace_id,
      notificationId: current.id,
      type: finalStatus === "dead_lettered" ? "notification.dead_lettered" : "notification.failed",
      payload: {
        message_id: current.id,
        status: finalStatus,
        attempt_number: attemptNumber,
        error_class: result.errorClass,
        error_code: result.errorCode,
        reason: statusReason
      }
    });
    if (finalStatus === "dead_lettered") counters.deliveryDeadLettered.inc();
    else counters.notificationsFailed.inc();
    logger.warn({ notification_id: current.id, error_class: result.errorClass }, "Delivery reached terminal failure");
  });
}
