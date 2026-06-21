import type { FastifyInstance } from "fastify";
import { getAnyActor } from "../auth/context";
import { prisma } from "../../db/prisma";

export async function registerUsageRoutes(app: FastifyInstance) {
  app.get("/v1/usage/summary", async (request) => {
    const actor = await getAnyActor(request);
    const [total, delivered, failed, suppressed, retryScheduled, deadLettered, webhookFailures] = await Promise.all([
      prisma.notification.count({ where: { workspace_id: actor.workspaceId } }),
      prisma.notification.count({ where: { workspace_id: actor.workspaceId, status: "delivered" } }),
      prisma.notification.count({ where: { workspace_id: actor.workspaceId, status: "failed" } }),
      prisma.notification.count({ where: { workspace_id: actor.workspaceId, status: "suppressed" } }),
      prisma.notification.count({ where: { workspace_id: actor.workspaceId, status: "retry_scheduled" } }),
      prisma.notification.count({ where: { workspace_id: actor.workspaceId, status: "dead_lettered" } }),
      prisma.webhookDelivery.count({ where: { workspace_id: actor.workspaceId, status: { in: ["failed", "retry_scheduled"] } } })
    ]);
    return {
      total,
      delivered,
      failed,
      suppressed,
      retry_scheduled: retryScheduled,
      dead_lettered: deadLettered,
      webhook_failures: webhookFailures,
      success_rate: total === 0 ? 0 : delivered / total
    };
  });

  app.get("/v1/usage/timeseries", async (request) => {
    const actor = await getAnyActor(request);
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const events = await prisma.notificationEvent.groupBy({
      by: ["type"],
      where: { workspace_id: actor.workspaceId, created_at: { gte: since } },
      _count: { _all: true }
    });
    return { window: "24h", data: events.map((event) => ({ type: event.type, count: event._count._all })) };
  });
}
