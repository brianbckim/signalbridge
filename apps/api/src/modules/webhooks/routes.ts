import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  OUTBOX_EVENT_TYPES,
  QUEUES,
  assertSafeWebhookUrl,
  createWebhookEndpointSchema,
  decryptString,
  encryptString,
  makeId,
  randomToken,
  sendSafeWebhookRequest,
  signWebhook,
  SignalBridgeError,
} from "@signalbridge/shared";
import { getEnv } from "../../config/env";
import { prisma } from "../../db/prisma";
import { getAnyActor } from "../auth/context";
import { requireRole } from "../../utils/rbac";

function publicEndpoint(endpoint: {
  id: string;
  url: string;
  description: string | null;
  subscribed_events: unknown;
  secret_last_four: string;
  status: string;
  created_at: Date;
  updated_at: Date;
}) {
  return {
    id: endpoint.id,
    url: endpoint.url,
    description: endpoint.description,
    subscribed_events: endpoint.subscribed_events,
    secret_last_four: endpoint.secret_last_four,
    status: endpoint.status,
    created_at: endpoint.created_at,
    updated_at: endpoint.updated_at,
  };
}

const replayableWebhookDeliveryStatuses = new Set(["failed", "retry_scheduled"]);

export async function registerWebhookRoutes(app: FastifyInstance) {
  app.post("/v1/webhook-endpoints", async (request) => {
    const actor = await getAnyActor(request, "webhooks:write");
    if (actor.type === "user") requireRole(actor.role, "developer");
    const body = createWebhookEndpointSchema.parse(request.body);
    await assertSafeWebhookUrl(body.url, getEnv().ALLOW_LOCAL_WEBHOOKS);
    const secret = `whsec_${randomToken(24)}`;
    const endpoint = await prisma.webhookEndpoint.create({
      data: {
        id: makeId("wh"),
        workspace_id: actor.workspaceId,
        url: body.url,
        description: body.description,
        subscribed_events: body.subscribed_events,
        secret_encrypted: encryptString(secret, getEnv().ENCRYPTION_KEY_BASE64),
        secret_last_four: secret.slice(-4),
        status: "active",
      },
    });
    await prisma.auditLog.create({
      data: {
        id: makeId("aud"),
        workspace_id: actor.workspaceId,
        actor_type: actor.type === "user" ? "user" : "api_key",
        actor_id: actor.type === "user" ? actor.userId : actor.apiKeyId,
        action: "webhook.created",
        target_type: "webhook_endpoint",
        target_id: endpoint.id,
      },
    });
    return { ...publicEndpoint(endpoint), secret };
  });

  app.get("/v1/webhook-endpoints", async (request) => {
    const actor = await getAnyActor(request, "webhooks:read");
    const endpoints = await prisma.webhookEndpoint.findMany({
      where: { workspace_id: actor.workspaceId },
      orderBy: { created_at: "desc" },
    });
    return { data: endpoints.map(publicEndpoint) };
  });

  app.get("/v1/webhook-endpoints/:id", async (request) => {
    const actor = await getAnyActor(request, "webhooks:read");
    const params = z.object({ id: z.string() }).parse(request.params);
    const endpoint = await prisma.webhookEndpoint.findFirst({
      where: { id: params.id, workspace_id: actor.workspaceId },
    });
    if (!endpoint)
      throw new SignalBridgeError(
        "resource_not_found",
        "Webhook endpoint not found.",
        404,
      );
    return publicEndpoint(endpoint);
  });

  app.patch("/v1/webhook-endpoints/:id", async (request) => {
    const actor = await getAnyActor(request, "webhooks:write");
    if (actor.type === "user") requireRole(actor.role, "developer");
    const params = z.object({ id: z.string() }).parse(request.params);
    const body = createWebhookEndpointSchema
      .partial()
      .extend({
        status: z.enum(["active", "disabled"]).optional(),
        rotate_secret: z.boolean().optional(),
      })
      .parse(request.body);
    const existing = await prisma.webhookEndpoint.findFirst({
      where: { id: params.id, workspace_id: actor.workspaceId },
    });
    if (!existing)
      throw new SignalBridgeError(
        "resource_not_found",
        "Webhook endpoint not found.",
        404,
      );
    if (body.url)
      await assertSafeWebhookUrl(body.url, getEnv().ALLOW_LOCAL_WEBHOOKS);
    const rotatedSecret = body.rotate_secret
      ? `whsec_${randomToken(24)}`
      : null;
    const endpoint = await prisma.webhookEndpoint.update({
      where: { id: existing.id },
      data: {
        url: body.url,
        description: body.description,
        subscribed_events: body.subscribed_events,
        status: body.status,
        secret_encrypted: rotatedSecret
          ? encryptString(rotatedSecret, getEnv().ENCRYPTION_KEY_BASE64)
          : undefined,
        secret_last_four: rotatedSecret ? rotatedSecret.slice(-4) : undefined,
      },
    });
    await prisma.auditLog.create({
      data: {
        id: makeId("aud"),
        workspace_id: actor.workspaceId,
        actor_type: actor.type === "user" ? "user" : "api_key",
        actor_id: actor.type === "user" ? actor.userId : actor.apiKeyId,
        action: rotatedSecret ? "webhook.rotated" : "webhook.updated",
        target_type: "webhook_endpoint",
        target_id: endpoint.id,
      },
    });
    return rotatedSecret
      ? { ...publicEndpoint(endpoint), secret: rotatedSecret }
      : publicEndpoint(endpoint);
  });

  app.delete("/v1/webhook-endpoints/:id", async (request) => {
    const actor = await getAnyActor(request, "webhooks:write");
    if (actor.type === "user") requireRole(actor.role, "developer");
    const params = z.object({ id: z.string() }).parse(request.params);
    const endpoint = await prisma.webhookEndpoint.findFirst({
      where: { id: params.id, workspace_id: actor.workspaceId },
    });
    if (!endpoint)
      throw new SignalBridgeError(
        "resource_not_found",
        "Webhook endpoint not found.",
        404,
      );
    const updated = await prisma.webhookEndpoint.update({
      where: { id: endpoint.id },
      data: { status: "disabled" },
    });
    await prisma.auditLog.create({
      data: {
        id: makeId("aud"),
        workspace_id: actor.workspaceId,
        actor_type: actor.type === "user" ? "user" : "api_key",
        actor_id: actor.type === "user" ? actor.userId : actor.apiKeyId,
        action: "webhook.disabled",
        target_type: "webhook_endpoint",
        target_id: endpoint.id,
      },
    });
    return publicEndpoint(updated);
  });

  app.post("/v1/webhook-endpoints/:id/test", async (request) => {
    const actor = await getAnyActor(request, "webhooks:write");
    if (actor.type === "user") requireRole(actor.role, "developer");
    const params = z.object({ id: z.string() }).parse(request.params);
    const endpoint = await prisma.webhookEndpoint.findFirst({
      where: { id: params.id, workspace_id: actor.workspaceId },
    });
    if (!endpoint)
      throw new SignalBridgeError(
        "resource_not_found",
        "Webhook endpoint not found.",
        404,
      );
    if (endpoint.status !== "active") {
      throw new SignalBridgeError(
        "invalid_request",
        "Webhook endpoint must be active before sending a test event.",
        409,
      );
    }
    const secret = decryptString(
      endpoint.secret_encrypted,
      getEnv().ENCRYPTION_KEY_BASE64,
    );
    const payload = {
      id: makeId("evt"),
      type: "webhook.test",
      created_at: new Date().toISOString(),
      data: { workspace_id: actor.workspaceId },
    };
    const raw = JSON.stringify(payload);
    const timestamp = String(Math.floor(Date.now() / 1000));
    const response = await sendSafeWebhookRequest(endpoint.url, {
      headers: {
        "Content-Type": "application/json",
        "SignalBridge-Event-Id": payload.id,
        "SignalBridge-Timestamp": timestamp,
        "SignalBridge-Signature": signWebhook(secret, timestamp, raw),
      },
      body: raw,
      allowLocal: getEnv().ALLOW_LOCAL_WEBHOOKS,
      timeoutMs: 5000,
      maxResponseBytes: 500,
    });
    await prisma.auditLog.create({
      data: {
        id: makeId("aud"),
        workspace_id: actor.workspaceId,
        actor_type: actor.type === "user" ? "user" : "api_key",
        actor_id: actor.type === "user" ? actor.userId : actor.apiKeyId,
        action: "webhook.test_sent",
        target_type: "webhook_endpoint",
        target_id: endpoint.id,
        metadata_json: { status: response.status },
      },
    });
    return {
      ok: response.ok,
      status: response.status,
      response_excerpt: response.body,
    };
  });

  app.get("/v1/webhook-deliveries", async (request) => {
    const actor = await getAnyActor(request, "webhooks:read");
    const query = z
      .object({
        status: z.string().optional(),
        limit: z.coerce.number().int().min(1).max(100).default(50),
      })
      .parse(request.query);
    const deliveries = await prisma.webhookDelivery.findMany({
      where: { workspace_id: actor.workspaceId, status: query.status as never },
      include: { endpoint: true },
      orderBy: { created_at: "desc" },
      take: query.limit,
    });
    return {
      data: deliveries.map((delivery) => ({
        id: delivery.id,
        endpoint_id: delivery.webhook_endpoint_id,
        endpoint_url: delivery.endpoint.url,
        endpoint_status: delivery.endpoint.status,
        event_type: delivery.event_type,
        status: delivery.status,
        attempt_count: delivery.attempt_count,
        next_retry_at: delivery.next_retry_at,
        last_http_status: delivery.last_http_status,
        last_error: delivery.last_error,
        response_excerpt: delivery.response_excerpt,
        created_at: delivery.created_at,
        updated_at: delivery.updated_at,
      })),
    };
  });

  app.get("/v1/webhook-deliveries/:id", async (request) => {
    const actor = await getAnyActor(request, "webhooks:read");
    const params = z.object({ id: z.string() }).parse(request.params);
    const delivery = await prisma.webhookDelivery.findFirst({
      where: { id: params.id, workspace_id: actor.workspaceId },
      include: {
        endpoint: true,
        attempts: { orderBy: { attempt_number: "asc" } },
      },
    });
    if (!delivery)
      throw new SignalBridgeError(
        "resource_not_found",
        "Webhook delivery not found.",
        404,
      );
    return delivery;
  });

  app.post("/v1/webhook-deliveries/:id/replay", async (request) => {
    const actor = await getAnyActor(request, "webhooks:write");
    if (actor.type === "user") requireRole(actor.role, "developer");
    const params = z.object({ id: z.string() }).parse(request.params);
    const delivery = await prisma.webhookDelivery.findFirst({
      where: { id: params.id, workspace_id: actor.workspaceId },
      include: { endpoint: true },
    });
    if (!delivery)
      throw new SignalBridgeError(
        "resource_not_found",
        "Webhook delivery not found.",
        404,
      );
    if (!replayableWebhookDeliveryStatuses.has(delivery.status)) {
      throw new SignalBridgeError(
        "invalid_request",
        "Only failed or retry-scheduled webhook deliveries can be replayed.",
        409,
      );
    }
    if (delivery.endpoint.status !== "active") {
      throw new SignalBridgeError(
        "invalid_request",
        "Webhook endpoint must be active before replaying a delivery.",
        409,
      );
    }
    const updated = await prisma.$transaction(async (tx) => {
      const replay = await tx.webhookDelivery.update({
        where: { id: delivery.id },
        data: { status: "pending", next_retry_at: null },
      });
      await tx.outboxEvent.create({
        data: {
          id: makeId("out"),
          workspace_id: actor.workspaceId,
          aggregate_type: "webhook_delivery",
          aggregate_id: replay.id,
          event_type: OUTBOX_EVENT_TYPES.webhookDeliveryRequested,
          payload_json: {
            webhookDeliveryId: replay.id,
            workspaceId: actor.workspaceId,
            manualReplay: true,
          },
          queue_name: QUEUES.webhookDelivery,
          status: "pending",
        },
      });
      await tx.auditLog.create({
        data: {
          id: makeId("aud"),
          workspace_id: actor.workspaceId,
          actor_type: actor.type === "user" ? "user" : "api_key",
          actor_id: actor.type === "user" ? actor.userId : actor.apiKeyId,
          action: "webhook.replay_requested",
          target_type: "webhook_delivery",
          target_id: replay.id,
        },
      });
      return replay;
    });
    return { id: updated.id, status: updated.status };
  });
}
