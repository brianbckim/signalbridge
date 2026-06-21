import type { Prisma, PrismaClient } from "@prisma/client";
import {
  EVENT_TYPES,
  OUTBOX_EVENT_TYPES,
  QUEUES,
  makeId,
} from "@signalbridge/shared";

type Tx = Prisma.TransactionClient | PrismaClient;

export async function appendNotificationEvent(
  tx: Tx,
  input: {
    workspaceId: string;
    notificationId: string;
    type: string;
    payload: Record<string, unknown>;
    createWebhooks?: boolean;
  },
) {
  await tx.$queryRaw`
    SELECT id FROM notifications
    WHERE id = ${input.notificationId}
    FOR UPDATE
  `;
  const last = await tx.notificationEvent.findFirst({
    where: { notification_id: input.notificationId },
    orderBy: { sequence: "desc" },
    select: { sequence: true },
  });
  const event = await tx.notificationEvent.create({
    data: {
      id: makeId("evt"),
      workspace_id: input.workspaceId,
      notification_id: input.notificationId,
      type: input.type,
      sequence: (last?.sequence ?? 0) + 1,
      payload_json: input.payload as Prisma.InputJsonValue,
    },
  });

  if (input.createWebhooks !== false) {
    await createWebhookDeliveriesForEvent(tx, {
      workspaceId: input.workspaceId,
      eventId: event.id,
      eventType: input.type,
      payload: input.payload,
    });
  }

  return event;
}

export async function createWebhookDeliveriesForEvent(
  tx: Tx,
  input: {
    workspaceId: string;
    eventId: string;
    eventType: string;
    payload: Record<string, unknown>;
  },
) {
  if (!input.eventType.startsWith("notification.")) return [];
  const endpoints = await tx.webhookEndpoint.findMany({
    where: { workspace_id: input.workspaceId, status: "active" },
  });
  const deliveries = [];
  for (const endpoint of endpoints) {
    const subscribed = Array.isArray(endpoint.subscribed_events)
      ? (endpoint.subscribed_events as string[])
      : [];
    if (!subscribed.includes(input.eventType) && !subscribed.includes("*"))
      continue;
    const delivery = await tx.webhookDelivery.create({
      data: {
        id: makeId("whd"),
        workspace_id: input.workspaceId,
        webhook_endpoint_id: endpoint.id,
        notification_event_id: input.eventId,
        event_type: input.eventType,
        payload_json: {
          id: input.eventId,
          type: input.eventType,
          created_at: new Date().toISOString(),
          data: input.payload,
        } as Prisma.InputJsonValue,
        status: "pending",
      },
    });
    await enqueueWebhookDelivery(
      tx,
      input.workspaceId,
      delivery.id,
      "notification_event_created",
    );
    await appendWebhookDeliveryCreatedAudit(
      tx,
      input.workspaceId,
      delivery.id,
      input.eventType,
    );
    deliveries.push(delivery);
  }
  return deliveries;
}

export async function enqueueMessageDelivery(
  tx: Tx,
  workspaceId: string,
  notificationId: string,
  reason: string,
) {
  await tx.outboxEvent.create({
    data: {
      id: makeId("out"),
      workspace_id: workspaceId,
      aggregate_type: "notification",
      aggregate_id: notificationId,
      event_type: OUTBOX_EVENT_TYPES.messageDeliveryRequested,
      payload_json: { notificationId, workspaceId, reason },
      queue_name: QUEUES.messageDelivery,
      status: "pending",
    },
  });
}

export async function enqueueWebhookDelivery(
  tx: Tx,
  workspaceId: string,
  deliveryId: string,
  reason: string,
) {
  await tx.outboxEvent.create({
    data: {
      id: makeId("out"),
      workspace_id: workspaceId,
      aggregate_type: "webhook_delivery",
      aggregate_id: deliveryId,
      event_type: OUTBOX_EVENT_TYPES.webhookDeliveryRequested,
      payload_json: { webhookDeliveryId: deliveryId, workspaceId, reason },
      queue_name: QUEUES.webhookDelivery,
      status: "pending",
    },
  });
}

async function appendWebhookDeliveryCreatedAudit(
  tx: Tx,
  workspaceId: string,
  deliveryId: string,
  eventType: string,
) {
  await tx.auditLog.create({
    data: {
      id: makeId("aud"),
      workspace_id: workspaceId,
      actor_type: "system",
      action: EVENT_TYPES.webhookDeliveryCreated,
      target_type: "webhook_delivery",
      target_id: deliveryId,
      metadata_json: { event_type: eventType },
    },
  });
}
