import type { FastifyInstance } from "fastify";
import { Prisma, type IdempotencyKey } from "@prisma/client";
import { z } from "zod";
import Handlebars from "handlebars";
import {
  OUTBOX_EVENT_TYPES,
  QUEUES,
  WORKSPACE_PLAN_LIMITS,
  canonicalJson,
  createMessageSchema,
  encryptString,
  hashAddress,
  isCancelable,
  makeId,
  maskEmail,
  sha256Hex,
  SignalBridgeError
} from "@signalbridge/shared";
import { counters } from "@signalbridge/metrics";
import { appendNotificationEvent } from "@signalbridge/domain-events";
import { getEnv } from "../../config/env";
import { prisma } from "../../db/prisma";
import { consumeFixedWindow } from "../../middleware/rate-limit";
import { setRateLimitHeaders } from "../../utils/http";
import { getAnyActor, getApiActor } from "../auth/context";

const listQuerySchema = z.object({
  status: z.string().optional(),
  channel: z.literal("email").optional(),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  recipient_hash: z.string().optional(),
  metadata_key: z.string().optional()
});

type IdempotencyReplay = { replay: true; status: number; body: Prisma.JsonValue };
type IdempotencyClaim = { replay: false; idempotency: IdempotencyKey };

async function findExistingIdempotency(input: {
  workspaceId: string;
  key: string;
  requestHash: string;
  method: string;
  path: string;
}) {
  const existing = await prisma.idempotencyKey.findUnique({
    where: {
      workspace_id_method_path_key: {
        workspace_id: input.workspaceId,
        method: input.method,
        path: input.path,
        key: input.key
      }
    }
  });
  if (existing) return resolveExistingIdempotency(existing, input.requestHash);
  return null;
}

async function resolveExistingIdempotency(
  existing: {
    id: string;
    request_hash: string;
    status: string;
    response_status: number | null;
    response_body_json: Prisma.JsonValue | null;
    locked_until: Date | null;
    expires_at: Date;
  },
  requestHash: string
): Promise<IdempotencyReplay | null> {
  if (existing.expires_at.getTime() <= Date.now()) return null;
  if (existing.request_hash !== requestHash) {
    throw new SignalBridgeError("idempotency_key_conflict", "Idempotency key was already used with a different request body.", 409);
  }
  if (existing.status === "completed" && existing.response_status && existing.response_body_json) {
    counters.idempotencyHits.inc();
    return { replay: true as const, status: existing.response_status, body: existing.response_body_json };
  }

  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 50));
    const refreshed = await prisma.idempotencyKey.findUnique({ where: { id: existing.id } });
    if (!refreshed) break;
    if (refreshed.request_hash !== requestHash) {
      throw new SignalBridgeError("idempotency_key_conflict", "Idempotency key was already used with a different request body.", 409);
    }
    if (refreshed.status === "completed" && refreshed.response_status && refreshed.response_body_json) {
      counters.idempotencyHits.inc();
      return { replay: true as const, status: refreshed.response_status, body: refreshed.response_body_json };
    }
    if (refreshed.status === "failed") {
      throw new SignalBridgeError("idempotency_key_failed", "The original idempotent request failed.", 409);
    }
    if (isClaimableIdempotency(refreshed)) return null;
  }

  if (isClaimableIdempotency(existing)) return null;
  throw new SignalBridgeError("request_in_progress", "A request with this idempotency key is still processing.", 409);
}

function isClaimableIdempotency(existing: { status: string; locked_until: Date | null; expires_at: Date }) {
  const now = Date.now();
  return existing.expires_at.getTime() <= now || (existing.status === "processing" && (existing.locked_until?.getTime() ?? 0) <= now);
}

async function reserveIdempotency(input: {
  workspaceId: string;
  key: string;
  requestHash: string;
  method: string;
  path: string;
}): Promise<IdempotencyReplay | IdempotencyClaim> {
  const id = makeId("idem");
  const where = {
    workspace_id_method_path_key: {
      workspace_id: input.workspaceId,
      method: input.method,
      path: input.path,
      key: input.key
    }
  };
  const created = await prisma.idempotencyKey.createMany({
    data: {
      id,
      workspace_id: input.workspaceId,
      key: input.key,
      method: input.method,
      path: input.path,
      request_hash: input.requestHash,
      status: "processing",
      locked_until: new Date(Date.now() + 30_000),
      expires_at: new Date(Date.now() + 24 * 60 * 60 * 1000)
    },
    skipDuplicates: true
  });
  const idempotency = await prisma.idempotencyKey.findUnique({ where });
  if (!idempotency) {
    throw new SignalBridgeError("request_in_progress", "A request with this idempotency key is still processing.", 409);
  }
  if (created.count === 1) return { replay: false as const, idempotency };
  if (isClaimableIdempotency(idempotency)) {
    const now = new Date();
    const claimed = await prisma.idempotencyKey.updateMany({
      where: {
        id: idempotency.id,
        OR: [{ expires_at: { lte: now } }, { status: "processing", locked_until: { lte: now } }, { status: "processing", locked_until: null }]
      },
      data: {
        request_hash: input.requestHash,
        status: "processing",
        response_status: null,
        response_body_json: Prisma.DbNull,
        resource_type: null,
        resource_id: null,
        locked_until: new Date(Date.now() + 30_000),
        expires_at: new Date(Date.now() + 24 * 60 * 60 * 1000)
      }
    });
    if (claimed.count === 1) {
      const refreshed = await prisma.idempotencyKey.findUniqueOrThrow({ where: { id: idempotency.id } });
      return { replay: false as const, idempotency: refreshed };
    }
  }
  const resolved = await resolveExistingIdempotency(idempotency, input.requestHash);
  if (resolved) return resolved;
  throw new SignalBridgeError("request_in_progress", "A request with this idempotency key is still processing.", 409);
}

export async function registerMessageRoutes(app: FastifyInstance) {
  app.post("/v1/messages", async (request, reply) => {
    const actor = await getApiActor(request, "messages:write");
    const idempotencyKey = request.headers["idempotency-key"];
    if (!idempotencyKey || Array.isArray(idempotencyKey)) {
      throw new SignalBridgeError("invalid_request", "Idempotency-Key header is required.", 400);
    }
    const body = createMessageSchema.parse(request.body);
    const requestHash = sha256Hex(`POST /v1/messages ${canonicalJson(body)}`);

    const existingIdempotency = await findExistingIdempotency({
      workspaceId: actor.workspaceId,
      key: idempotencyKey,
      requestHash,
      method: "POST",
      path: "/v1/messages"
    });
    if (existingIdempotency?.replay) {
      reply.code(existingIdempotency.status);
      return existingIdempotency.body;
    }

    const env = getEnv();
    const redis = (app as unknown as { redis: import("ioredis").default }).redis;
    const workspace = await prisma.workspace.findUniqueOrThrow({
      where: { id: actor.workspaceId },
      select: { plan: true }
    });
    const workspacePlanLimit = WORKSPACE_PLAN_LIMITS[workspace.plan].messagesPerHour;
    const keyLimit = await consumeFixedWindow(
      redis,
      `api-key:${actor.apiKeyId}:messages:minute`,
      env.MESSAGE_RATE_LIMIT_PER_MINUTE,
      60
    );
    const workspaceLimit = await consumeFixedWindow(
      redis,
      `workspace:${actor.workspaceId}:messages:hour`,
      Math.min(env.WORKSPACE_RATE_LIMIT_PER_HOUR, workspacePlanLimit),
      3600
    );
    setRateLimitHeaders(reply, keyLimit.remaining < workspaceLimit.remaining ? keyLimit : workspaceLimit);

    const reservation = await reserveIdempotency({
      workspaceId: actor.workspaceId,
      key: idempotencyKey,
      requestHash,
      method: "POST",
      path: "/v1/messages"
    });
    if (reservation.replay) {
      reply.code(reservation.status);
      return reservation.body;
    }

    let response: {
      id: string;
      status: string;
      channel: string;
      recipient: string;
      template_id: string | null;
      created_at: Date;
    };
    try {
      response = await prisma.$transaction(async (tx) => {
        const template = await tx.template.findFirst({
          where: { id: body.template_id, workspace_id: actor.workspaceId, status: "active" }
        });
        if (!template) throw new SignalBridgeError("template_not_found", "Template not found.", 404);

        let renderedSubject: string;
        let renderedBody: string;
        try {
          renderedSubject = Handlebars.compile(template.subject_template)(body.template_data);
          renderedBody = Handlebars.compile(template.body_template)(body.template_data);
        } catch (error) {
          throw new SignalBridgeError("template_render_failed", "Template rendering failed.", 400, {
            message: error instanceof Error ? error.message : "unknown"
          });
        }

        const recipientHash = hashAddress(body.to, env.API_KEY_HASH_SECRET);
        const suppression = await tx.suppression.findUnique({
          where: {
            workspace_id_channel_address_hash: {
              workspace_id: actor.workspaceId,
              channel: body.channel,
              address_hash: recipientHash
            }
          }
        });

        const notification = await tx.notification.create({
          data: {
            id: makeId("msg"),
            workspace_id: actor.workspaceId,
            channel: body.channel,
            recipient_encrypted: encryptString(body.to, env.ENCRYPTION_KEY_BASE64),
            recipient_hash: recipientHash,
            recipient_masked: maskEmail(body.to),
            template_id: template.id,
            template_version: template.version,
            rendered_subject: renderedSubject,
            rendered_body: renderedBody,
            metadata_json: body.metadata as Prisma.InputJsonValue,
            status: suppression ? "suppressed" : "queued",
            status_reason: suppression ? `suppressed:${suppression.reason}` : null,
            idempotency_key_id: reservation.idempotency.id
          }
        });

        await appendNotificationEvent(tx, {
          workspaceId: actor.workspaceId,
          notificationId: notification.id,
          type: "notification.accepted",
          payload: {
            message_id: notification.id,
            status: "accepted",
            metadata: body.metadata,
            request_id: request.id
          }
        });

        if (suppression) {
          await appendNotificationEvent(tx, {
            workspaceId: actor.workspaceId,
            notificationId: notification.id,
            type: "notification.suppressed",
            payload: {
              message_id: notification.id,
              status: "suppressed",
              reason: suppression.reason,
              metadata: body.metadata
            }
          });
          counters.notificationsSuppressed.inc();
        } else {
          await appendNotificationEvent(tx, {
            workspaceId: actor.workspaceId,
            notificationId: notification.id,
            type: "notification.queued",
            payload: {
              message_id: notification.id,
              status: "queued",
              metadata: body.metadata
            }
          });
          await tx.outboxEvent.create({
            data: {
              id: makeId("out"),
              workspace_id: actor.workspaceId,
              aggregate_type: "notification",
              aggregate_id: notification.id,
              event_type: OUTBOX_EVENT_TYPES.messageDeliveryRequested,
              payload_json: { notificationId: notification.id, workspaceId: actor.workspaceId },
              queue_name: QUEUES.messageDelivery,
              status: "pending"
            }
          });
        }

        const bodyJson = {
          id: notification.id,
          status: notification.status,
          channel: notification.channel,
          recipient: notification.recipient_masked,
          template_id: notification.template_id,
          created_at: notification.created_at
        };

        await tx.idempotencyKey.update({
          where: { id: reservation.idempotency.id },
          data: {
            status: "completed",
            response_status: 202,
            response_body_json: bodyJson,
            resource_type: "notification",
            resource_id: notification.id,
            locked_until: null
          }
        });

        counters.notificationsCreated.inc();
        return bodyJson;
      });
    } catch (error) {
      await prisma.idempotencyKey
        .update({
          where: { id: reservation.idempotency.id },
          data: { status: "failed", locked_until: null }
        })
        .catch(() => undefined);
      throw error;
    }

    reply.code(202);
    return response;
  });

  app.get("/v1/messages", async (request) => {
    const actor = await getAnyActor(request, "messages:read");
    const query = listQuerySchema.parse(request.query);
    const where: Prisma.NotificationWhereInput = {
      workspace_id: actor.workspaceId,
      status: query.status as Prisma.EnumNotificationStatusFilter | undefined,
      channel: query.channel,
      recipient_hash: query.recipient_hash,
      metadata_json: query.metadata_key
        ? ({ path: [query.metadata_key], not: Prisma.JsonNull } as Prisma.JsonFilter<"Notification">)
        : undefined
    };
    const messages = await prisma.notification.findMany({
      where,
      take: query.limit,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
      orderBy: [{ created_at: "desc" }, { id: "desc" }],
      include: {
        delivery_attempts: {
          orderBy: { attempt_number: "desc" },
          take: 1
        }
      }
    });
    return {
      data: messages
        .map((message) => ({
          id: message.id,
          channel: message.channel,
          recipient: message.recipient_masked,
          status: message.status,
          status_reason: message.status_reason,
          template_id: message.template_id,
          provider_message_id: message.provider_message_id,
          attempt_count: message.attempt_count,
          created_at: message.created_at,
          updated_at: message.updated_at,
          last_attempt: message.delivery_attempts[0] ?? null
        })),
      next_cursor: messages.length === query.limit ? messages.at(-1)?.id : null
    };
  });

  app.get("/v1/messages/:message_id", async (request) => {
    const actor = await getAnyActor(request, "messages:read");
    const params = z.object({ message_id: z.string() }).parse(request.params);
    const message = await prisma.notification.findFirst({
      where: { id: params.message_id, workspace_id: actor.workspaceId },
      include: {
        events: { orderBy: { sequence: "asc" } },
        delivery_attempts: { orderBy: { attempt_number: "asc" } },
        idempotency_key: true
      }
    });
    if (!message) throw new SignalBridgeError("resource_not_found", "Message not found.", 404);
    const webhookDeliveries = await prisma.webhookDelivery.findMany({
      where: { notification_event: { notification_id: message.id } },
      include: { endpoint: true },
      orderBy: { created_at: "desc" },
      take: 50
    });
    return {
      id: message.id,
      channel: message.channel,
      recipient: message.recipient_masked,
      status: message.status,
      status_reason: message.status_reason,
      template_id: message.template_id,
      template_version: message.template_version,
      rendered_subject: message.rendered_subject,
      rendered_body: message.rendered_body,
      metadata: message.metadata_json,
      provider: message.provider,
      provider_message_id: message.provider_message_id,
      attempt_count: message.attempt_count,
      created_at: message.created_at,
      updated_at: message.updated_at,
      first_sent_at: message.first_sent_at,
      delivered_at: message.delivered_at,
      failed_at: message.failed_at,
      idempotency: message.idempotency_key
        ? {
            id: message.idempotency_key.id,
            key: message.idempotency_key.key,
            status: message.idempotency_key.status,
            resource_id: message.idempotency_key.resource_id
          }
        : null,
      events: message.events,
      delivery_attempts: message.delivery_attempts,
      webhook_deliveries: webhookDeliveries.map((delivery) => ({
        id: delivery.id,
        endpoint_url: delivery.endpoint.url,
        endpoint_status: delivery.endpoint.status,
        event_type: delivery.event_type,
        status: delivery.status,
        attempt_count: delivery.attempt_count,
        last_http_status: delivery.last_http_status,
        last_error: delivery.last_error,
        created_at: delivery.created_at,
        updated_at: delivery.updated_at
      }))
    };
  });

  app.get("/v1/messages/:message_id/events", async (request) => {
    const actor = await getAnyActor(request, "messages:read");
    const params = z.object({ message_id: z.string() }).parse(request.params);
    const message = await prisma.notification.findFirst({
      where: { id: params.message_id, workspace_id: actor.workspaceId },
      select: { id: true }
    });
    if (!message) throw new SignalBridgeError("resource_not_found", "Message not found.", 404);
    const events = await prisma.notificationEvent.findMany({
      where: { notification_id: message.id },
      orderBy: { sequence: "asc" }
    });
    return { data: events };
  });

  app.get("/v1/messages/:message_id/events/stream", async (request, reply) => {
    const actor = await getAnyActor(request, "messages:read");
    const params = z.object({ message_id: z.string() }).parse(request.params);
    const message = await prisma.notification.findFirst({
      where: { id: params.message_id, workspace_id: actor.workspaceId },
      select: { id: true }
    });
    if (!message) throw new SignalBridgeError("resource_not_found", "Message not found.", 404);
    reply.raw.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive"
    });
    reply.hijack();
    let lastSequence = 0;
    const send = async () => {
      const events = await prisma.notificationEvent.findMany({
        where: { notification_id: message.id, sequence: { gt: lastSequence } },
        orderBy: { sequence: "asc" }
      });
      for (const event of events) {
        lastSequence = event.sequence;
        reply.raw.write(`id: ${event.sequence}\n`);
        reply.raw.write(`event: ${event.type}\n`);
        reply.raw.write(`data: ${JSON.stringify(event)}\n\n`);
      }
    };
    await send();
    const interval = setInterval(() => void send(), 2000);
    request.raw.on("close", () => clearInterval(interval));
  });

  app.post("/v1/messages/:message_id/cancel", async (request) => {
    const actor = await getAnyActor(request, "messages:write");
    const params = z.object({ message_id: z.string() }).parse(request.params);
    const result = await prisma.$transaction(async (tx) => {
      const message = await tx.notification.findFirst({
        where: { id: params.message_id, workspace_id: actor.workspaceId }
      });
      if (!message) throw new SignalBridgeError("resource_not_found", "Message not found.", 404);
      if (!isCancelable(message.status)) {
        throw new SignalBridgeError("message_not_cancelable", "Only queued messages can be canceled.", 409);
      }
      const updated = await tx.notification.update({
        where: { id: message.id },
        data: { status: "canceled", status_reason: "canceled_by_actor" }
      });
      await appendNotificationEvent(tx, {
        workspaceId: actor.workspaceId,
        notificationId: message.id,
        type: "notification.canceled",
        payload: { message_id: message.id, status: "canceled" }
      });
      return updated;
    });
    return { id: result.id, status: result.status };
  });
}
