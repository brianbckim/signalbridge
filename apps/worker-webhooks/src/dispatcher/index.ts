import { PrismaClient } from "@prisma/client";
import { createLogger } from "@signalbridge/logging";
import { counters, histograms } from "@signalbridge/metrics";
import {
  decryptString,
  makeId,
  sendSafeWebhookRequest,
  SignalBridgeError,
} from "@signalbridge/shared";
import { getEnv } from "../config/env";
import { webhookNextRetry } from "../retry/policy";
import { signedHeaders } from "../signer/index";

export type WebhookJobData = {
  webhookDeliveryId: string;
  workspaceId: string;
  manualReplay?: boolean;
};

const logger = createLogger("worker-webhooks");

export async function dispatchWebhook(
  prisma: PrismaClient,
  data: WebhookJobData,
) {
  const env = getEnv();
  const delivery = await prisma.webhookDelivery.findFirst({
    where: { id: data.webhookDeliveryId, workspace_id: data.workspaceId },
    include: { endpoint: true },
  });
  if (!delivery || delivery.status === "succeeded") return { ignored: true };

  const attempt = await prisma.$transaction(async (tx) => {
    const claimed = await tx.webhookDelivery.updateMany({
      where: {
        id: delivery.id,
        workspace_id: data.workspaceId,
        OR: [
          { status: "pending" },
          { status: "retry_scheduled" },
          {
            status: "sending",
            updated_at: { lt: new Date(Date.now() - 30_000) },
          },
        ],
      },
      data: {
        status: "sending",
        attempt_count: { increment: 1 },
        next_retry_at: null,
      },
    });
    if (claimed.count !== 1) return null;
    const updated = await tx.webhookDelivery.findUniqueOrThrow({
      where: { id: delivery.id },
      include: { endpoint: true },
    });
    const attemptNumber = updated.attempt_count;
    const created = await tx.webhookDeliveryAttempt.create({
      data: {
        id: makeId("att"),
        webhook_delivery_id: delivery.id,
        attempt_number: attemptNumber,
        status: "started",
        started_at: new Date(),
      },
    });
    await tx.auditLog.create({
      data: {
        id: makeId("aud"),
        workspace_id: delivery.workspace_id,
        actor_type: "system",
        action: "webhook.delivery_started",
        target_type: "webhook_delivery",
        target_id: delivery.id,
        metadata_json: {
          attempt_number: attemptNumber,
          manual_replay: Boolean(data.manualReplay),
        },
      },
    });
    return { updated, created, attemptNumber };
  });

  if (!attempt) return { ignored: true, reason: "already_claimed" };
  const attemptNumber = attempt.attemptNumber;
  if (attempt.updated.endpoint.status !== "active") {
    const message = "Webhook endpoint is disabled.";
    await markFailure(
      prisma,
      delivery.id,
      attempt.created.id,
      attemptNumber,
      null,
      null,
      message,
      { terminal: true },
    );
    return { ok: false, error: message };
  }
  const secret = decryptString(
    attempt.updated.endpoint.secret_encrypted,
    env.ENCRYPTION_KEY_BASE64,
  );
  const rawBody = JSON.stringify(delivery.payload_json);
  const eventId =
    typeof delivery.payload_json === "object" &&
    delivery.payload_json &&
    "id" in delivery.payload_json
      ? String((delivery.payload_json as { id: unknown }).id)
      : delivery.id;
  const started = process.hrtime.bigint();
  try {
    const response = await sendSafeWebhookRequest(attempt.updated.endpoint.url, {
      headers: signedHeaders(secret, rawBody, eventId) as Record<
        string,
        string
      >,
      body: rawBody,
      allowLocal: env.ALLOW_LOCAL_WEBHOOKS,
      timeoutMs: 5000,
      maxResponseBytes: 1000,
    });
    const excerpt = response.body;
    histograms.webhookDeliveryDuration.observe(
      Number(process.hrtime.bigint() - started) / 1_000_000_000,
    );
    if (response.ok) {
      await prisma.$transaction(async (tx) => {
        await tx.webhookDeliveryAttempt.update({
          where: { id: attempt.created.id },
          data: {
            status: "succeeded",
            http_status: response.status,
            response_excerpt: excerpt,
            completed_at: new Date(),
          },
        });
        await tx.webhookDelivery.update({
          where: { id: delivery.id },
          data: {
            status: "succeeded",
            last_http_status: response.status,
            response_excerpt: excerpt,
            last_error: null,
            next_retry_at: null,
          },
        });
        await tx.auditLog.create({
          data: {
            id: makeId("aud"),
            workspace_id: delivery.workspace_id,
            actor_type: "system",
            action: "webhook.delivery_succeeded",
            target_type: "webhook_delivery",
            target_id: delivery.id,
            metadata_json: { http_status: response.status },
          },
        });
      });
      counters.webhookDeliveries.inc();
      return { ok: true };
    }
    await markFailure(
      prisma,
      delivery.id,
      attempt.created.id,
      attemptNumber,
      response.status,
      excerpt,
      `HTTP ${response.status}`,
    );
    return { ok: false, status: response.status };
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Webhook request failed";
    const terminal = error instanceof SignalBridgeError;
    await markFailure(
      prisma,
      delivery.id,
      attempt.created.id,
      attemptNumber,
      null,
      null,
      message,
      { terminal },
    );
    return { ok: false, error: message };
  }
}

async function markFailure(
  prisma: PrismaClient,
  deliveryId: string,
  attemptId: string,
  attemptNumber: number,
  httpStatus: number | null,
  responseExcerpt: string | null,
  message: string,
  options: { terminal?: boolean } = {},
) {
  const env = getEnv();
  const exhausted =
    options.terminal || attemptNumber >= env.WEBHOOK_MAX_ATTEMPTS;
  const nextRetryAt = exhausted ? null : webhookNextRetry(attemptNumber + 1);
  await prisma.$transaction(async (tx) => {
    const delivery = await tx.webhookDelivery.findUniqueOrThrow({
      where: { id: deliveryId },
    });
    await tx.webhookDeliveryAttempt.update({
      where: { id: attemptId },
      data: {
        status: "failed",
        http_status: httpStatus,
        error_message: message,
        response_excerpt: responseExcerpt,
        completed_at: new Date(),
      },
    });
    await tx.webhookDelivery.update({
      where: { id: deliveryId },
      data: {
        status: exhausted ? "failed" : "retry_scheduled",
        next_retry_at: nextRetryAt,
        last_http_status: httpStatus,
        last_error: message,
        response_excerpt: responseExcerpt,
      },
    });
    await tx.auditLog.create({
      data: {
        id: makeId("aud"),
        workspace_id: delivery.workspace_id,
        actor_type: "system",
        action: exhausted
          ? "webhook.delivery_failed"
          : "webhook.retry_scheduled",
        target_type: "webhook_delivery",
        target_id: deliveryId,
        metadata_json: {
          attempt_number: attemptNumber,
          next_retry_at: nextRetryAt?.toISOString(),
          http_status: httpStatus,
        },
      },
    });
  });
  counters.webhookDeliveryFailures.inc();
  if (!exhausted) counters.webhookRetriesScheduled.inc();
  logger.warn(
    { webhook_delivery_id: deliveryId, attempt_number: attemptNumber },
    "Webhook delivery failed",
  );
}
