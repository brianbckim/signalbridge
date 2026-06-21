import type { FastifyInstance } from "fastify";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { counters } from "@signalbridge/metrics";
import { appendNotificationEvent } from "@signalbridge/domain-events";
import {
  canonicalJson,
  makeId,
  nextStatusForProviderEvent,
  verifyWebhookSignature,
  SignalBridgeError,
} from "@signalbridge/shared";
import { getEnv } from "../../config/env";
import { prisma } from "../../db/prisma";

const callbackSchema = z.object({
  provider_event_id: z.string(),
  provider_message_id: z.string(),
  type: z.enum(["delivered", "bounced", "provider_accepted"]),
  occurred_at: z.string(),
  payload: z.record(z.unknown()).default({}),
});

export async function registerProviderCallbackRoutes(app: FastifyInstance) {
  app.post("/internal/provider-callbacks/simulator", async (request) => {
    const body = callbackSchema.parse(request.body);
    assertProviderCallbackSignature(request.headers, body);
    const notification = await prisma.notification.findFirst({
      where: { provider_message_id: body.provider_message_id },
    });

    const result = await prisma.$transaction(async (tx) => {
      const inserted = await tx.providerEvent.createMany({
        data: {
          id: makeId("pevt"),
          provider: "simulator",
          provider_event_id: body.provider_event_id,
          provider_message_id: body.provider_message_id,
          notification_id: notification?.id,
          event_type: body.type,
          payload_json: body.payload as Prisma.InputJsonValue,
          received_at: new Date(),
        },
        skipDuplicates: true,
      });
      if (inserted.count === 0) return { ok: true, duplicate: true };

      if (!notification) return { ok: true, mapped: false };

      const projection = nextStatusForProviderEvent(
        notification.status,
        body.type,
      );
      if (projection.status) {
        const data =
          projection.status === "delivered"
            ? {
                status: projection.status,
                delivered_at: new Date(),
                status_reason: null,
              }
            : {
                status: projection.status,
                failed_at: new Date(),
                status_reason: `provider:${body.type}`,
              };
        await tx.notification.update({ where: { id: notification.id }, data });
        if (projection.status === "delivered")
          counters.notificationsDelivered.inc();
        if (projection.status === "failed") counters.notificationsFailed.inc();
      }

      await appendNotificationEvent(tx, {
        workspaceId: notification.workspace_id,
        notificationId: notification.id,
        type: projection.eventType,
        payload: {
          message_id: notification.id,
          status: projection.status ?? notification.status,
          provider_message_id: body.provider_message_id,
          provider_event_id: body.provider_event_id,
          provider_type: body.type,
          late: projection.late,
          payload: body.payload,
        },
      });

      if (body.type === "bounced") {
        await tx.suppression.upsert({
          where: {
            workspace_id_channel_address_hash: {
              workspace_id: notification.workspace_id,
              channel: notification.channel,
              address_hash: notification.recipient_hash,
            },
          },
          update: { reason: "bounce", source: "provider" },
          create: {
            id: makeId("sup"),
            workspace_id: notification.workspace_id,
            channel: notification.channel,
            address_hash: notification.recipient_hash,
            reason: "bounce",
            source: "provider",
          },
        });
      }

      return {
        ok: true,
        mapped: true,
        status: projection.status ?? notification.status,
      };
    });

    return result;
  });
}

function assertProviderCallbackSignature(
  headers: Record<string, unknown>,
  body: z.infer<typeof callbackSchema>,
) {
  const timestamp = headerValue(headers["signalbridge-provider-timestamp"]);
  const signature = headerValue(headers["signalbridge-provider-signature"]);
  if (!timestamp || !signature) {
    throw new SignalBridgeError(
      "provider_callback_unauthenticated",
      "Provider callback signature is required.",
      401,
    );
  }
  const timestampMs = Number(timestamp) * 1000;
  if (
    !Number.isFinite(timestampMs) ||
    Math.abs(Date.now() - timestampMs) > 5 * 60 * 1000
  ) {
    throw new SignalBridgeError(
      "provider_callback_unauthenticated",
      "Provider callback timestamp is outside the allowed window.",
      401,
    );
  }
  const raw = canonicalJson(body);
  if (
    !verifyWebhookSignature(
      getEnv().PROVIDER_CALLBACK_SECRET,
      timestamp,
      raw,
      signature,
    )
  ) {
    throw new SignalBridgeError(
      "provider_callback_unauthenticated",
      "Provider callback signature is invalid.",
      401,
    );
  }
}

function headerValue(value: unknown) {
  return Array.isArray(value)
    ? String(value[0] ?? "")
    : typeof value === "string"
      ? value
      : undefined;
}
