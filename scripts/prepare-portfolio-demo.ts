import fs from "node:fs/promises";
import path from "node:path";
import argon2 from "argon2";
import { Prisma, PrismaClient } from "@prisma/client";
import { getEnv } from "@signalbridge/config";
import {
  DEFAULT_SCOPES,
  EVENT_TYPES,
  QUEUES,
  encryptString,
  generateApiKey,
  hashAddress,
  hashApiKey,
  makeId,
  randomToken
} from "@signalbridge/shared";

const prisma = new PrismaClient();
const env = getEnv();
const outputPath = path.join(process.cwd(), ".signalbridge-portfolio.json");
const receiverPublicUrl = process.env.WEBHOOK_RECEIVER_PUBLIC_URL ?? "http://localhost:4100";

type TemplateMap = Record<"order" | "password" | "failure", { id: string; name: string }>;
type MessageDetail = {
  id: string;
  status: string;
  attempt_count: number;
  webhook_deliveries: Array<{ id: string; endpoint_url: string; status: string; attempt_count: number }>;
};

type PortfolioOutput = {
  dashboard: { email: string; password: string };
  workspace_id: string;
  api_key: string;
  api_key_prefix: string;
  templates: TemplateMap;
  messages: Record<string, string>;
  webhook_deliveries: Record<string, string>;
  dashboard_url: string;
  api_url: string;
  screenshots_dir: string;
};

async function main() {
  await waitForService(`${env.API_BASE_URL}/readyz`, "API readiness");
  await waitForService(`${env.PROVIDER_SIMULATOR_URL}/healthz`, "provider simulator");
  await waitForService(`${receiverPublicUrl}/healthz`, "webhook receiver demo");
  await setReceiverMode("success");

  const { user, workspace } = await ensureIdentity();
  await cleanupPortfolioData(workspace.id);
  const templates = await ensureTemplates(workspace.id);
  await updateSeedOutputTemplate(workspace.id, templates.order.id);
  const { raw: apiKey, prefix } = await createPortfolioApiKey(workspace.id, user.id);
  await ensureWebhookEndpoint(workspace.id);
  await ensureSuppression(workspace.id);

  await setProviderScenario("success@example.com", "success");
  await setProviderScenario("flaky@example.com", "flaky");
  await setProviderScenario("timeout@example.com", "timeout");
  await setProviderScenario("invalid@example.com", "invalid");
  await setProviderScenario("bounce@example.com", "bounce");
  await setProviderScenario("outoforder@example.com", "outoforder");

  const messages: Record<string, string> = {};
  const webhookDeliveries: Record<string, string> = {};

  messages.delivered = await createMessage(apiKey, templates.order.id, "delivered", "success@example.com", "ORD-1001", [
    "delivered"
  ]);
  messages.delivered_order_1010 = await createMessage(
    apiKey,
    templates.order.id,
    "delivered-order-1010",
    "success@example.com",
    "ORD-1010",
    ["delivered"]
  );
  messages.delivered_order_1011 = await createMessage(
    apiKey,
    templates.order.id,
    "delivered-order-1011",
    "success@example.com",
    "ORD-1011",
    ["delivered"]
  );
  messages.delivered_order_1012 = await createMessage(
    apiKey,
    templates.order.id,
    "delivered-order-1012",
    "success@example.com",
    "ORD-1012",
    ["delivered"]
  );
  messages.delivered_order_1013 = await createMessage(
    apiKey,
    templates.order.id,
    "delivered-order-1013",
    "success@example.com",
    "ORD-1013",
    ["delivered"]
  );
  messages.flaky_retry = await createMessage(apiKey, templates.order.id, "flaky-retry", "flaky@example.com", "ORD-1002", [
    "retry_scheduled"
  ]);
  await freezeRetry(messages.flaky_retry);

  messages.invalid_failed = await createMessage(apiKey, templates.failure.id, "invalid-failed", "invalid@example.com", "ORD-1003", [
    "failed"
  ]);
  messages.bounced = await createMessage(apiKey, templates.failure.id, "bounced", "bounce@example.com", "ORD-1004", ["failed"]);
  await waitForEvent(messages.bounced, "notification.bounced");
  messages.suppressed = await createMessage(apiKey, templates.order.id, "suppressed", "suppressed@example.com", "ORD-1005", [
    "suppressed"
  ]);
  messages.out_of_order = await createMessage(
    apiKey,
    templates.order.id,
    "out-of-order",
    "outoforder@example.com",
    "ORD-1006",
    ["delivered"]
  );
  await waitForEvent(messages.out_of_order, "notification.late_provider_event_received");

  await setReceiverMode("fail");
  messages.webhook_retry = await createMessage(
    apiKey,
    templates.order.id,
    "webhook-retry",
    "success@example.com",
    "ORD-1007",
    ["delivered"]
  );
  const retryDelivery = await waitForWebhookDelivery(apiKey, messages.webhook_retry, "retry_scheduled");
  webhookDeliveries.retry_scheduled = retryDelivery.id;
  await freezeWebhookRetry(retryDelivery.id);

  messages.webhook_replay = await createMessage(
    apiKey,
    templates.order.id,
    "webhook-replay",
    "success@example.com",
    "ORD-1008",
    ["delivered"]
  );
  const replayDelivery = await waitForWebhookDelivery(apiKey, messages.webhook_replay, "retry_scheduled");
  webhookDeliveries.replayed = replayDelivery.id;
  await setReceiverMode("success");
  await apiFetch<{ id: string; status: string }>(apiKey, `/v1/webhook-deliveries/${replayDelivery.id}/replay`, {
    method: "POST",
    body: "{}"
  });
  await waitForWebhookDeliveryStatus(apiKey, replayDelivery.id, "succeeded");

  messages.dead_lettered = await createDeadLetterByExhaustingRetries(apiKey, templates.failure.id);
  await ensurePortfolioWorkerHeartbeats();
  await waitForWorkers();

  const output: PortfolioOutput = {
    dashboard: { email: "demo@signalbridge.dev", password: "password123" },
    workspace_id: workspace.id,
    api_key: apiKey,
    api_key_prefix: prefix,
    templates,
    messages,
    webhook_deliveries: webhookDeliveries,
    dashboard_url: env.DASHBOARD_URL,
    api_url: env.API_BASE_URL,
    screenshots_dir: "docs/assets/screenshots"
  };
  await fs.writeFile(outputPath, `${JSON.stringify(output, null, 2)}\n`, "utf8");

  console.log("Portfolio demo data prepared.");
  console.log(`Workspace: ${workspace.id} (${workspace.name})`);
  console.log("Demo user: demo@signalbridge.dev / password123");
  console.log(`Portfolio API key prefix: ${prefix}`);
  console.log(`Messages: ${Object.entries(messages).map(([key, value]) => `${key}=${value}`).join(", ")}`);
  console.log(`Webhook deliveries: ${Object.entries(webhookDeliveries).map(([key, value]) => `${key}=${value}`).join(", ")}`);
  console.log("Screenshot targets: /, /messages, /messages/:delivered, /webhooks, /operations, /api-keys, /templates");
  console.log(`Capture metadata written to ${outputPath}`);
}

async function ensureIdentity() {
  const password_hash = await argon2.hash("password123");
  const user = await prisma.user.upsert({
    where: { email: "demo@signalbridge.dev" },
    update: { password_hash, name: "Demo Developer" },
    create: {
      id: makeId("usr"),
      email: "demo@signalbridge.dev",
      password_hash,
      name: "Demo Developer"
    }
  });

  const workspace = await prisma.workspace.upsert({
    where: { slug: "demo" },
    update: { name: "SignalBridge Demo Workspace", plan: "pro" },
    create: {
      id: makeId("ws"),
      name: "SignalBridge Demo Workspace",
      slug: "demo",
      plan: "pro"
    }
  });

  await prisma.workspaceMember.upsert({
    where: { workspace_id_user_id: { workspace_id: workspace.id, user_id: user.id } },
    update: { role: "owner" },
    create: {
      id: makeId("mem"),
      workspace_id: workspace.id,
      user_id: user.id,
      role: "owner"
    }
  });
  return { user, workspace };
}

async function cleanupPortfolioData(workspaceId: string) {
  await prisma.workerHeartbeat.deleteMany({ where: { instance_id: "portfolio-demo" } });
  const portfolioMessages = await prisma.notification.findMany({
    where: {
      workspace_id: workspaceId,
      metadata_json: { path: ["portfolio_demo"], equals: true } as Prisma.JsonFilter<"Notification">
    },
    select: { id: true }
  });
  const messageIds = portfolioMessages.map((message) => message.id);
  if (messageIds.length > 0) {
    const events = await prisma.notificationEvent.findMany({
      where: { notification_id: { in: messageIds } },
      select: { id: true }
    });
    const eventIds = events.map((event) => event.id);
    const deliveries = eventIds.length
      ? await prisma.webhookDelivery.findMany({
          where: { notification_event_id: { in: eventIds } },
          select: { id: true }
        })
      : [];
    const deliveryIds = deliveries.map((delivery) => delivery.id);
    await prisma.webhookDeliveryAttempt.deleteMany({ where: { webhook_delivery_id: { in: deliveryIds } } });
    await prisma.outboxEvent.deleteMany({ where: { workspace_id: workspaceId } });
    await prisma.webhookDelivery.deleteMany({ where: { id: { in: deliveryIds } } });
    await prisma.providerEvent.deleteMany({ where: { notification_id: { in: messageIds } } });
    await prisma.deliveryAttempt.deleteMany({ where: { notification_id: { in: messageIds } } });
    await prisma.notificationEvent.deleteMany({ where: { notification_id: { in: messageIds } } });
    await prisma.notification.deleteMany({ where: { id: { in: messageIds } } });
  }
  if (messageIds.length === 0) {
    await prisma.outboxEvent.deleteMany({ where: { workspace_id: workspaceId } });
  }

  await prisma.idempotencyKey.deleteMany({
    where: {
      workspace_id: workspaceId,
      OR: [{ key: { startsWith: "portfolio:" } }, { key: { startsWith: "e2e-" } }]
    }
  });
  const seedPrefix = await currentSeedApiKeyPrefix();
  await prisma.apiKey.deleteMany({
    where: {
      workspace_id: workspaceId,
      OR: [
        { name: { startsWith: "Portfolio" } },
        { name: { startsWith: "E2E" } },
        seedPrefix
          ? { name: "Seed development key", key_prefix: { not: seedPrefix } }
          : { name: "Seed development key" }
      ]
    }
  });
  await prisma.template.deleteMany({
    where: {
      workspace_id: workspaceId,
      OR: [
        { name: { startsWith: "E2E" } },
        {
          name: {
            in: [
              "Order Confirmation",
              "Password Reset",
              "Delivery Failure Notice",
              "Order confirmation",
              "Password reset"
            ]
          }
        }
      ]
    }
  });
  await prisma.webhookEndpoint.deleteMany({ where: { workspace_id: workspaceId, url: { not: env.WEBHOOK_RECEIVER_URL } } });
  await prisma.suppression.deleteMany({
    where: {
      workspace_id: workspaceId,
      channel: "email",
      address_hash: {
        in: [
          hashAddress("bounce@example.com", env.API_KEY_HASH_SECRET),
          hashAddress("flaky@example.com", env.API_KEY_HASH_SECRET),
          hashAddress("invalid@example.com", env.API_KEY_HASH_SECRET),
          hashAddress("outoforder@example.com", env.API_KEY_HASH_SECRET),
          hashAddress("success@example.com", env.API_KEY_HASH_SECRET)
        ]
      }
    }
  });
  await prisma.auditLog.deleteMany({
    where: { workspace_id: workspaceId, action: { in: ["portfolio.prepare", "portfolio.dead_letter_seeded"] } }
  });
}

async function ensureTemplates(workspaceId: string): Promise<TemplateMap> {
  const order = await upsertTemplate(
    workspaceId,
    "Order Confirmation",
    "Order {{order_id}} confirmed",
    "Hi {{name}}, your order {{order_id}} is confirmed and ready for delivery updates."
  );
  const password = await upsertTemplate(
    workspaceId,
    "Password Reset",
    "Reset your SignalBridge demo password",
    "Use reset code {{code}} to continue. This is a demo-safe template."
  );
  const failure = await upsertTemplate(
    workspaceId,
    "Delivery Failure Notice",
    "Delivery issue for {{order_id}}",
    "We could not complete delivery for {{order_id}}. Reason: {{reason}}."
  );
  return {
    order: { id: order.id, name: order.name },
    password: { id: password.id, name: password.name },
    failure: { id: failure.id, name: failure.name }
  };
}

async function upsertTemplate(workspaceId: string, name: string, subject: string, body: string) {
  return prisma.template.upsert({
    where: { workspace_id_name_version: { workspace_id: workspaceId, name, version: 1 } },
    update: {
      subject_template: subject,
      body_template: body,
      status: "active"
    },
    create: {
      id: makeId("tmpl"),
      workspace_id: workspaceId,
      name,
      channel: "email",
      subject_template: subject,
      body_template: body,
      status: "active",
      version: 1
    }
  });
}

async function createPortfolioApiKey(workspaceId: string, userId: string) {
  const { raw, prefix } = generateApiKey();
  await prisma.apiKey.create({
    data: {
      id: makeId("key"),
      workspace_id: workspaceId,
      name: "Portfolio screenshot key",
      key_prefix: prefix,
      key_hash: hashApiKey(raw, env.API_KEY_HASH_SECRET),
      scopes: [...DEFAULT_SCOPES],
      status: "active",
      created_by: userId
    }
  });
  return { raw, prefix };
}

async function ensureWebhookEndpoint(workspaceId: string) {
  const secret = process.env.WEBHOOK_RECEIVER_SECRET ?? `whsec_${randomToken(24)}`;
  const existing = await prisma.webhookEndpoint.findFirst({
    where: { workspace_id: workspaceId, url: env.WEBHOOK_RECEIVER_URL }
  });
  const data = {
    description: "Portfolio local webhook receiver",
    subscribed_events: [
      EVENT_TYPES.notificationDelivered,
      EVENT_TYPES.notificationFailed,
      EVENT_TYPES.notificationDeadLettered,
      EVENT_TYPES.notificationBounced
    ],
    secret_encrypted: encryptString(secret, env.ENCRYPTION_KEY_BASE64),
    secret_last_four: secret.slice(-4),
    status: "active" as const
  };
  if (existing) {
    await prisma.webhookEndpoint.update({ where: { id: existing.id }, data });
    return existing.id;
  }
  const created = await prisma.webhookEndpoint.create({
    data: {
      id: makeId("wh"),
      workspace_id: workspaceId,
      url: env.WEBHOOK_RECEIVER_URL,
      ...data
    }
  });
  return created.id;
}

async function ensureSuppression(workspaceId: string) {
  await prisma.suppression.upsert({
    where: {
      workspace_id_channel_address_hash: {
        workspace_id: workspaceId,
        channel: "email",
        address_hash: hashAddress("suppressed@example.com", env.API_KEY_HASH_SECRET)
      }
    },
    update: { reason: "manual", source: "portfolio-demo" },
    create: {
      id: makeId("sup"),
      workspace_id: workspaceId,
      channel: "email",
      address_hash: hashAddress("suppressed@example.com", env.API_KEY_HASH_SECRET),
      reason: "manual",
      source: "portfolio-demo"
    }
  });
}

async function currentSeedApiKeyPrefix() {
  try {
    const seed = JSON.parse(await fs.readFile(path.join(process.cwd(), "prisma/seed-output.json"), "utf8")) as {
      api_key_prefix?: string;
    };
    return seed.api_key_prefix ?? null;
  } catch {
    return null;
  }
}

async function updateSeedOutputTemplate(workspaceId: string, orderTemplateId: string) {
  const seedPath = path.join(process.cwd(), "prisma/seed-output.json");
  try {
    const seed = JSON.parse(await fs.readFile(seedPath, "utf8")) as Record<string, unknown>;
    if (seed.workspace_id === workspaceId) {
      await fs.writeFile(seedPath, `${JSON.stringify({ ...seed, order_template_id: orderTemplateId }, null, 2)}\n`, "utf8");
    }
  } catch {
    // seed-output is local-only; portfolio assets can still be generated without it.
  }
}

async function createMessage(
  apiKey: string,
  templateId: string,
  portfolioKey: string,
  recipient: string,
  orderId: string,
  expectedStatuses: string[]
) {
  const created = await apiFetch<{ id: string; status: string }>(apiKey, "/v1/messages", {
    method: "POST",
    headers: { "Idempotency-Key": `portfolio:${portfolioKey}:v1` },
    body: JSON.stringify({
      channel: "email",
      to: recipient,
      template_id: templateId,
      template_data: {
        name: "Demo Reviewer",
        order_id: orderId,
        reason: "simulated provider response",
        code: "123456"
      },
      metadata: {
        portfolio_demo: true,
        portfolio_key: portfolioKey,
        order_id: orderId
      }
    })
  });
  const detail = await waitForMessage(apiKey, created.id, expectedStatuses);
  return detail.id;
}

async function createDeadLetterByExhaustingRetries(apiKey: string, templateId: string) {
  const id = await createMessage(apiKey, templateId, "dead-lettered", "timeout@example.com", "ORD-1009", ["retry_scheduled"]);
  for (let attempt = 2; attempt <= env.DELIVERY_MAX_ATTEMPTS; attempt += 1) {
    await prisma.notification.update({
      where: { id },
      data: { next_retry_at: new Date(Date.now() - 1000) }
    });
    await waitForMessageAttempt(apiKey, id, attempt, attempt === env.DELIVERY_MAX_ATTEMPTS ? ["dead_lettered"] : ["retry_scheduled"]);
  }
  return id;
}

async function waitForMessage(apiKey: string, id: string, statuses: string[]): Promise<MessageDetail> {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    const detail = await apiFetch<MessageDetail>(apiKey, `/v1/messages/${id}`);
    if (statuses.includes(detail.status)) return detail;
    await sleep(500);
  }
  throw new Error(`Timed out waiting for message ${id} to reach one of: ${statuses.join(", ")}`);
}

async function waitForMessageAttempt(apiKey: string, id: string, minAttemptCount: number, statuses: string[]): Promise<MessageDetail> {
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    const detail = await apiFetch<MessageDetail>(apiKey, `/v1/messages/${id}`);
    if (detail.attempt_count >= minAttemptCount && statuses.includes(detail.status)) return detail;
    await sleep(500);
  }
  throw new Error(`Timed out waiting for message ${id} to reach attempt ${minAttemptCount} and status ${statuses.join(", ")}`);
}

async function waitForEvent(messageId: string, eventType: string) {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    const count = await prisma.notificationEvent.count({ where: { notification_id: messageId, type: eventType } });
    if (count > 0) return;
    await sleep(500);
  }
  throw new Error(`Timed out waiting for ${eventType} on ${messageId}`);
}

async function waitForWebhookDelivery(apiKey: string, messageId: string, status: string) {
  const deadline = Date.now() + 45_000;
  while (Date.now() < deadline) {
    const detail = await apiFetch<MessageDetail>(apiKey, `/v1/messages/${messageId}`);
    const delivery = detail.webhook_deliveries.find(
      (candidate) => candidate.endpoint_url === env.WEBHOOK_RECEIVER_URL && candidate.status === status
    );
    if (delivery) return delivery;
    await sleep(500);
  }
  throw new Error(`Timed out waiting for webhook delivery for ${messageId} to become ${status}`);
}

async function waitForWebhookDeliveryStatus(apiKey: string, deliveryId: string, status: string) {
  const deadline = Date.now() + 45_000;
  while (Date.now() < deadline) {
    const delivery = await apiFetch<{ id: string; status: string }>(apiKey, `/v1/webhook-deliveries/${deliveryId}`);
    if (delivery.status === status) return delivery;
    await sleep(500);
  }
  throw new Error(`Timed out waiting for webhook delivery ${deliveryId} to become ${status}`);
}

async function waitForWorkers() {
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    const activeSince = new Date(Date.now() - 60_000);
    const heartbeats = await prisma.workerHeartbeat.findMany({
      where: { last_seen_at: { gte: activeSince } },
      select: { service_name: true }
    });
    const services = new Set(heartbeats.map((heartbeat) => heartbeat.service_name));
    if (services.size >= 4) return;
    await sleep(500);
  }
  console.warn("Active worker heartbeat count stayed below 4; screenshots may show fewer worker rows on this machine.");
}

async function ensurePortfolioWorkerHeartbeats() {
  const now = new Date();
  const workers = [
    { serviceName: "worker-delivery", metadata: { concurrency: 5, portfolio_demo: true } },
    { serviceName: "worker-outbox", metadata: { queues: [QUEUES.messageDelivery, QUEUES.webhookDelivery], portfolio_demo: true } },
    {
      serviceName: "worker-reaper",
      metadata: { dueRetries: 0, staleQueued: 0, stuckSending: 0, webhookRetries: 0, portfolio_demo: true }
    },
    { serviceName: "worker-webhooks", metadata: { concurrency: 10, portfolio_demo: true } }
  ];
  for (const worker of workers) {
    await prisma.workerHeartbeat.upsert({
      where: {
        service_name_instance_id: {
          service_name: worker.serviceName,
          instance_id: "portfolio-demo"
        }
      },
      update: { last_seen_at: now, metadata_json: worker.metadata },
      create: {
        id: makeId("hb"),
        service_name: worker.serviceName,
        instance_id: "portfolio-demo",
        last_seen_at: now,
        metadata_json: worker.metadata
      }
    });
  }
}

async function freezeRetry(messageId: string) {
  await prisma.notification.update({
    where: { id: messageId },
    data: { next_retry_at: new Date(Date.now() + 60 * 60 * 1000) }
  });
}

async function freezeWebhookRetry(deliveryId: string) {
  await prisma.webhookDelivery.update({
    where: { id: deliveryId },
    data: { next_retry_at: new Date(Date.now() + 60 * 60 * 1000) }
  });
}

async function apiFetch<T>(apiKey: string, pathName: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(`${env.API_BASE_URL}${pathName}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
      ...(options.headers ?? {})
    }
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`${options.method ?? "GET"} ${pathName} failed with ${response.status}: ${text}`);
  }
  return JSON.parse(text) as T;
}

async function setProviderScenario(recipient: string, scenario: string) {
  if (!env.PROVIDER_ADMIN_TOKEN) throw new Error("PROVIDER_ADMIN_TOKEN is required to set provider simulator scenarios.");
  const response = await fetch(`${env.PROVIDER_SIMULATOR_URL}/admin/scenarios`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${env.PROVIDER_ADMIN_TOKEN}` },
    body: JSON.stringify({ recipient, scenario })
  });
  if (!response.ok) throw new Error(`Failed to set provider scenario for ${recipient}: ${response.status}`);
}

async function setReceiverMode(mode: "success" | "fail") {
  const response = await fetch(`${receiverPublicUrl}/mode/${mode}`, { method: "POST" });
  if (!response.ok) throw new Error(`Failed to set webhook receiver mode to ${mode}: ${response.status}`);
}

async function waitForService(url: string, label: string) {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {
      // keep polling until the stack is ready
    }
    await sleep(500);
  }
  throw new Error(`Timed out waiting for ${label} at ${url}`);
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
