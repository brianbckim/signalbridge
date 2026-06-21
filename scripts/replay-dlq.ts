import { PrismaClient } from "@prisma/client";
import { OUTBOX_EVENT_TYPES, QUEUES, makeId } from "@signalbridge/shared";

const prisma = new PrismaClient();
const workspaceId = process.env.WORKSPACE_ID;
const messageId = process.argv[2];

if (!workspaceId || !messageId) {
  console.error("Usage: WORKSPACE_ID=ws_... pnpm replay:dlq msg_...");
  process.exit(1);
}

await prisma.$transaction(async (tx) => {
  const message = await tx.notification.findFirstOrThrow({
    where: { id: messageId, workspace_id: workspaceId, status: "dead_lettered" }
  });
  await tx.notification.update({
    where: { id: message.id },
    data: { status: "queued", status_reason: "manual_dlq_replay", next_retry_at: null }
  });
  await tx.outboxEvent.create({
    data: {
      id: makeId("out"),
      workspace_id: workspaceId,
      aggregate_type: "notification",
      aggregate_id: message.id,
      event_type: OUTBOX_EVENT_TYPES.messageDeliveryRequested,
      payload_json: { notificationId: message.id, workspaceId, manualReplay: true },
      queue_name: QUEUES.messageDelivery,
      status: "pending"
    }
  });
  await tx.auditLog.create({
    data: {
      id: makeId("aud"),
      workspace_id: workspaceId,
      actor_type: "system",
      action: "dlq.replay_requested",
      target_type: "notification",
      target_id: message.id
    }
  });
});

await prisma.$disconnect();
console.log(`Queued DLQ replay for ${messageId}`);
