import Fastify from "fastify";
import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import swagger from "@fastify/swagger";
import swaggerUi from "@fastify/swagger-ui";
import Redis from "ioredis";
import { createLogger, pinoOptions } from "@signalbridge/logging";
import { httpRequestDurationSeconds, httpRequestsTotal, metricsContentType, metricsText } from "@signalbridge/metrics";
import { requestId } from "@signalbridge/shared";
import { getEnv } from "./config/env";
import { prisma } from "./db/prisma";
import { registerErrorHandler } from "./middleware/errors";
import { registerApiKeyRoutes } from "./modules/api-keys/routes";
import { registerAuthRoutes } from "./modules/auth/routes";
import { registerMemberRoutes } from "./modules/members/routes";
import { registerMessageRoutes } from "./modules/messages/routes";
import { registerOperationsRoutes } from "./modules/operations/routes";
import { registerProviderCallbackRoutes } from "./modules/internal/provider-callbacks";
import { registerSuppressionRoutes } from "./modules/suppressions/routes";
import { registerTemplateRoutes } from "./modules/templates/routes";
import { registerUsageRoutes } from "./modules/usage/routes";
import { registerWebhookRoutes } from "./modules/webhooks/routes";
import { registerWorkspaceRoutes } from "./modules/workspaces/routes";

export async function buildApp() {
  const env = getEnv();
  const logger = createLogger("api", env.LOG_LEVEL);
  const app = Fastify({
    logger: pinoOptions("api", env.LOG_LEVEL),
    genReqId: () => requestId(),
    trustProxy: true
  });
  const redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 2 });
  app.decorate("redis", redis);

  registerErrorHandler(app);

  await app.register(cors, {
    origin: corsOrigin,
    credentials: true
  });
  await app.register(cookie);
  await app.register(swagger, {
    openapi: {
      info: {
        title: "SignalBridge API",
        version: "0.1.0",
        description: "Developer-facing transactional notification API"
      },
      servers: [{ url: env.API_BASE_URL }]
    }
  });
  await app.register(swaggerUi, { routePrefix: "/docs" });

  app.addHook("onRequest", async (request) => {
    (request as unknown as { startedAt: bigint }).startedAt = process.hrtime.bigint();
  });
  app.addHook("onResponse", async (request, reply) => {
    const startedAt = (request as unknown as { startedAt?: bigint }).startedAt;
    const route = request.routeOptions.url ?? request.url;
    const labels = {
      service: "api",
      method: request.method,
      route,
      status_code: String(reply.statusCode)
    };
    httpRequestsTotal.inc(labels);
    if (startedAt) {
      httpRequestDurationSeconds.observe(labels, Number(process.hrtime.bigint() - startedAt) / 1_000_000_000);
    }
  });

  app.get("/healthz", async () => ({ ok: true, service: "api" }));
  app.get("/readyz", async () => {
    await prisma.$queryRaw`select 1`;
    await redis.ping();
    return { ok: true, db: "ok", redis: "ok" };
  });
  app.get("/metrics", async (_request, reply) => {
    reply.header("Content-Type", metricsContentType());
    return metricsText();
  });

  await registerAuthRoutes(app);
  await registerWorkspaceRoutes(app);
  await registerMemberRoutes(app);
  await registerApiKeyRoutes(app);
  await registerTemplateRoutes(app);
  await registerSuppressionRoutes(app);
  await registerMessageRoutes(app);
  await registerWebhookRoutes(app);
  await registerUsageRoutes(app);
  await registerOperationsRoutes(app);
  await registerProviderCallbackRoutes(app);

  app.addHook("onClose", async () => {
    await redis.quit();
    await prisma.$disconnect();
  });

  return app;
}

function corsOrigin(origin: string | undefined, callback: (error: Error | null, allow: boolean) => void) {
  if (!origin) {
    callback(null, true);
    return;
  }
  const env = getEnv();
  const allowed = new Set([
    env.DASHBOARD_URL,
    ...(env.DASHBOARD_CORS_ORIGINS ?? "")
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean)
  ]);
  if (allowed.has(origin) || (env.NODE_ENV !== "production" && isLoopbackOrigin(origin))) {
    callback(null, true);
    return;
  }
  callback(null, false);
}

function isLoopbackOrigin(origin: string) {
  try {
    const url = new URL(origin);
    return (
      ["http:", "https:"].includes(url.protocol) &&
      ["localhost", "127.0.0.1", "::1", "[::1]"].includes(url.hostname.toLowerCase())
    );
  } catch {
    return false;
  }
}
