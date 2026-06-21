import type { FastifyInstance, FastifyRequest } from "fastify";
import { getAnyActor } from "../auth/context";
import { prisma } from "../../db/prisma";
import { requireRole } from "../../utils/rbac";

export async function registerOperationsRoutes(app: FastifyInstance) {
  app.get("/v1/operations/health", async (request) => {
    await getOperationsActor(request);
    const [db, redis] = await Promise.allSettled([
      prisma.$queryRaw`select 1`,
      (app as unknown as { redis: import("ioredis").default }).redis.ping(),
    ]);
    return {
      db: db.status === "fulfilled" ? "ok" : "error",
      redis: redis.status === "fulfilled" ? "ok" : "error",
      service: "api",
    };
  });

  app.get("/v1/operations/queues", async (request) => {
    const actor = await getOperationsActor(request);
    const pending = await prisma.outboxEvent.groupBy({
      by: ["queue_name", "status"],
      where: { workspace_id: actor.workspaceId },
      _count: { _all: true },
    });
    return {
      data: pending.map((row) => ({
        queue_name: row.queue_name,
        status: row.status,
        count: row._count._all,
      })),
    };
  });

  app.get("/v1/operations/workers", async (request) => {
    await getOperationsActor(request);
    const activeSince = new Date(Date.now() - 60_000);
    const heartbeats = await prisma.workerHeartbeat.findMany({
      where: { last_seen_at: { gte: activeSince } },
      orderBy: [{ service_name: "asc" }, { last_seen_at: "desc" }],
    });
    const realHeartbeats = heartbeats.filter(
      (heartbeat) => !isPortfolioHeartbeat(heartbeat),
    );
    const selected = realHeartbeats.length > 0 ? realHeartbeats : heartbeats;
    return {
      data: selected.sort((a, b) => {
        const serviceOrder = a.service_name.localeCompare(b.service_name);
        if (serviceOrder !== 0) return serviceOrder;
        return a.instance_id.localeCompare(b.instance_id);
      }),
    };
  });

  app.get("/v1/operations/dead-letters", async (request) => {
    const actor = await getOperationsActor(request);
    const messages = await prisma.notification.findMany({
      where: { workspace_id: actor.workspaceId, status: "dead_lettered" },
      orderBy: { updated_at: "desc" },
      take: 100,
      include: {
        delivery_attempts: { orderBy: { attempt_number: "desc" }, take: 1 },
      },
    });
    return {
      data: messages.map((message) => ({
        id: message.id,
        recipient: message.recipient_masked,
        status_reason: message.status_reason,
        attempt_count: message.attempt_count,
        last_attempt: message.delivery_attempts[0] ?? null,
        updated_at: message.updated_at,
      })),
    };
  });
}

async function getOperationsActor(request: FastifyRequest) {
  const actor = await getAnyActor(request, "operations:read");
  if (actor.type === "user") requireRole(actor.role, "developer");
  return actor;
}

function isPortfolioHeartbeat(heartbeat: { metadata_json: unknown }) {
  return Boolean(
    heartbeat.metadata_json &&
    typeof heartbeat.metadata_json === "object" &&
    "portfolio_demo" in heartbeat.metadata_json &&
    (heartbeat.metadata_json as { portfolio_demo?: unknown }).portfolio_demo ===
      true,
  );
}
