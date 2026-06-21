import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Queue } from "bullmq";
import Redis from "ioredis";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { Prisma, type WebhookDelivery } from "@prisma/client";
import {
  canonicalJson,
  encryptString,
  makeId,
  OUTBOX_EVENT_TYPES,
  QUEUES,
  signWebhook,
} from "@signalbridge/shared";
import { buildApp } from "../src/app";
import { OutboxPublisher } from "../../worker-outbox/src/publisher/index";
import { processDeliveryJob } from "../../worker-delivery/src/consumers/delivery";
import { dispatchWebhook } from "../../worker-webhooks/src/dispatcher/index";
import { runReaperOnce } from "../../worker-reaper/src/scheduled-retries/index";
import {
  cleanupFixture,
  createFixture,
  createNotification,
  createNotificationEvent,
  getTestEnv,
  integrationEnabled,
  prisma,
  type TestFixture,
} from "./helpers";

type TestServer = {
  server: Server;
  url: string;
  requests: Array<{
    headers: Record<string, string | string[] | undefined>;
    body: string;
  }>;
  close: () => Promise<void>;
};

describe.skipIf(!integrationEnabled)("workflow integration", () => {
  let fixture: TestFixture | null = null;
  const originalAllowLocalWebhooks = process.env.ALLOW_LOCAL_WEBHOOKS;

  beforeAll(() => {
    process.env.ALLOW_LOCAL_WEBHOOKS = "true";
  });

  beforeEach(async () => {
    fixture = await createFixture();
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
    await cleanupFixture(fixture);
    fixture = null;
  });

  afterAll(async () => {
    if (originalAllowLocalWebhooks === undefined)
      delete process.env.ALLOW_LOCAL_WEBHOOKS;
    else process.env.ALLOW_LOCAL_WEBHOOKS = originalAllowLocalWebhooks;
    await prisma.$disconnect();
  });

  it("outbox publisher publishes pending events", async () => {
    const redis = new Redis(process.env.REDIS_URL!, {
      maxRetriesPerRequest: null,
    });
    await redis.flushall();
    const queue = new Queue(QUEUES.messageDelivery, {
      connection: redis as never,
    });
    const notification = await createNotification(fixture!);
    const outbox = await prisma.outboxEvent.create({
      data: {
        id: makeId("out"),
        workspace_id: fixture!.workspace.id,
        aggregate_type: "notification",
        aggregate_id: notification.id,
        event_type: OUTBOX_EVENT_TYPES.messageDeliveryRequested,
        payload_json: {
          notificationId: notification.id,
          workspaceId: fixture!.workspace.id,
        },
        queue_name: QUEUES.messageDelivery,
        status: "pending",
        created_at: new Date(0),
      },
    });
    const publisher = new OutboxPublisher();

    try {
      expect(await publisher.publishBatch(1)).toBe(1);
      expect(
        (
          await prisma.outboxEvent.findUniqueOrThrow({
            where: { id: outbox.id },
          })
        ).status,
      ).toBe("published");
      expect(await queue.getJob(outbox.id)).not.toBeNull();
    } finally {
      await publisher.close();
      await queue.close();
      await redis.quit();
    }
  });

  it("delivery worker success scenario", async () => {
    const notification = await createNotification(fixture!);
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              provider_message_id: "sim_success",
              status: "delivered",
            }),
            { status: 200 },
          ),
      ),
    );

    const result = await processDeliveryJob(prisma, {
      notificationId: notification.id,
      workspaceId: fixture!.workspace.id,
    });

    expect(result).toMatchObject({ ok: true });
    const updated = await prisma.notification.findUniqueOrThrow({
      where: { id: notification.id },
      include: { events: true },
    });
    expect(updated.status).toBe("delivered");
    expect(updated.provider_message_id).toBe("sim_success");
    expect(updated.events.map((event) => event.type)).toContain(
      "notification.delivered",
    );
  });

  it("duplicate queue delivery job does not cause duplicate provider send", async () => {
    const notification = await createNotification(fixture!);
    const fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            provider_message_id: "sim_duplicate_job",
            status: "delivered",
          }),
          { status: 200 },
        ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const first = await processDeliveryJob(prisma, {
      notificationId: notification.id,
      workspaceId: fixture!.workspace.id,
    });
    const second = await processDeliveryJob(prisma, {
      notificationId: notification.id,
      workspaceId: fixture!.workspace.id,
    });

    expect(first).toMatchObject({ ok: true });
    expect(second).toMatchObject({ ignored: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(
      await prisma.deliveryAttempt.count({
        where: { notification_id: notification.id },
      }),
    ).toBe(1);
    expect(
      await prisma.notificationEvent.count({
        where: {
          notification_id: notification.id,
          type: "notification.delivered",
        },
      }),
    ).toBe(1);
  });

  it("provider timeout creates retry_scheduled", async () => {
    const notification = await createNotification(fixture!);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("aborted");
      }),
    );

    const result = await processDeliveryJob(prisma, {
      notificationId: notification.id,
      workspaceId: fixture!.workspace.id,
    });

    expect(result).toMatchObject({ ok: false, errorClass: "timeout" });
    const updated = await prisma.notification.findUniqueOrThrow({
      where: { id: notification.id },
    });
    expect(updated.status).toBe("retry_scheduled");
    expect(updated.next_retry_at).toBeTruthy();
  });

  it("flaky provider retries then succeeds", async () => {
    const notification = await createNotification(fixture!);
    let calls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        calls += 1;
        if (calls < 3) {
          return new Response(
            JSON.stringify({ error_code: "flaky", message: "try again" }),
            { status: 503 },
          );
        }
        return new Response(
          JSON.stringify({
            provider_message_id: "sim_flaky",
            status: "delivered",
          }),
          { status: 200 },
        );
      }),
    );

    await processDeliveryJob(prisma, {
      notificationId: notification.id,
      workspaceId: fixture!.workspace.id,
    });
    await processDeliveryJob(prisma, {
      notificationId: notification.id,
      workspaceId: fixture!.workspace.id,
    });
    await processDeliveryJob(prisma, {
      notificationId: notification.id,
      workspaceId: fixture!.workspace.id,
    });

    const updated = await prisma.notification.findUniqueOrThrow({
      where: { id: notification.id },
    });
    expect(updated.status).toBe("delivered");
    expect(updated.attempt_count).toBe(3);
  });

  it("uses a stable provider idempotency key across provider retries", async () => {
    const notification = await createNotification(fixture!);
    const providerKeys: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? "{}")) as {
          idempotency_key?: string;
        };
        providerKeys.push(body.idempotency_key ?? "");
        if (providerKeys.length < 2) {
          return new Response(
            JSON.stringify({ error_code: "flaky", message: "try again" }),
            { status: 503 },
          );
        }
        return new Response(
          JSON.stringify({
            provider_message_id: "sim_stable_retry",
            status: "delivered",
          }),
          { status: 200 },
        );
      }),
    );

    await processDeliveryJob(prisma, {
      notificationId: notification.id,
      workspaceId: fixture!.workspace.id,
    });
    await processDeliveryJob(prisma, {
      notificationId: notification.id,
      workspaceId: fixture!.workspace.id,
    });

    expect(providerKeys).toEqual([notification.id, notification.id]);
    const updated = await prisma.notification.findUniqueOrThrow({
      where: { id: notification.id },
    });
    expect(updated.status).toBe("delivered");
  });

  it("invalid recipient creates failed notification", async () => {
    const notification = await createNotification(fixture!, {
      recipient: "invalid@example.com",
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              error_code: "invalid_recipient",
              message: "Recipient is invalid.",
            }),
            { status: 400 },
          ),
      ),
    );

    await processDeliveryJob(prisma, {
      notificationId: notification.id,
      workspaceId: fixture!.workspace.id,
    });

    const updated = await prisma.notification.findUniqueOrThrow({
      where: { id: notification.id },
      include: { events: true },
    });
    expect(updated.status).toBe("failed");
    expect(updated.events.map((event) => event.type)).toContain(
      "notification.failed",
    );
  });

  it("retry exhaustion creates dead_lettered", async () => {
    const notification = await createNotification(fixture!, {
      attemptCount: 4,
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({ error_code: "transient", message: "still down" }),
            { status: 503 },
          ),
      ),
    );

    await processDeliveryJob(prisma, {
      notificationId: notification.id,
      workspaceId: fixture!.workspace.id,
    });

    const updated = await prisma.notification.findUniqueOrThrow({
      where: { id: notification.id },
      include: { events: true },
    });
    expect(updated.status).toBe("dead_lettered");
    expect(updated.status_reason).toBe("retry budget exhausted: still down");
    expect(updated.events.map((event) => event.type)).toContain(
      "notification.dead_lettered",
    );
    expect(
      updated.events.find((event) => event.type === "notification.dead_lettered")
        ?.payload_json,
    ).toMatchObject({ reason: "retry budget exhausted: still down" });
  });

  it("duplicate provider callback is deduplicated", async () => {
    const app = await buildApp();
    const providerMessageId = makeId("sim");
    const providerEventId = makeId("pevt");
    const notification = await createNotification(fixture!, {
      status: "sent",
      providerMessageId,
    });
    const payload = {
      provider_event_id: providerEventId,
      provider_message_id: providerMessageId,
      type: "delivered",
      occurred_at: new Date().toISOString(),
      payload: {},
    };

    try {
      const first = await injectProviderCallback(app, payload);
      const second = await injectProviderCallback(app, payload);

      expect(first.statusCode).toBe(200);
      expect(second.json()).toMatchObject({ ok: true, duplicate: true });
      expect(
        await prisma.providerEvent.count({
          where: { provider_message_id: providerMessageId },
        }),
      ).toBe(1);
      const updated = await prisma.notification.findUniqueOrThrow({
        where: { id: notification.id },
        include: { events: true },
      });
      expect(updated.status).toBe("delivered");
      expect(
        updated.events.filter(
          (event) => event.type === "notification.delivered",
        ),
      ).toHaveLength(1);
    } finally {
      await app.close();
    }
  });

  it("unsigned provider callback is rejected", async () => {
    const app = await buildApp();
    try {
      const response = await app.inject({
        method: "POST",
        url: "/internal/provider-callbacks/simulator",
        payload: {
          provider_event_id: makeId("pevt"),
          provider_message_id: makeId("sim"),
          type: "delivered",
          occurred_at: new Date().toISOString(),
          payload: {},
        },
      });

      expect(response.statusCode).toBe(401);
      expect(response.json()).toMatchObject({
        error: { code: "provider_callback_unauthenticated" },
      });
    } finally {
      await app.close();
    }
  });

  it("out-of-order provider callback does not regress current status", async () => {
    const app = await buildApp();
    const providerMessageId = makeId("sim");
    const notification = await createNotification(fixture!, {
      status: "sent",
      providerMessageId,
    });

    try {
      await injectProviderCallback(app, {
        provider_event_id: makeId("pevt"),
        provider_message_id: providerMessageId,
        type: "delivered",
        occurred_at: new Date().toISOString(),
        payload: {},
      });
      await injectProviderCallback(app, {
        provider_event_id: makeId("pevt"),
        provider_message_id: providerMessageId,
        type: "provider_accepted",
        occurred_at: new Date().toISOString(),
        payload: {},
      });

      const updated = await prisma.notification.findUniqueOrThrow({
        where: { id: notification.id },
        include: { events: true },
      });
      expect(updated.status).toBe("delivered");
      expect(updated.events.map((event) => event.type)).toContain(
        "notification.late_provider_event_received",
      );
    } finally {
      await app.close();
    }
  });

  it("reconciles provider callback that arrives before provider send is persisted", async () => {
    const app = await buildApp();
    const providerMessageId = makeId("sim");
    const notification = await createNotification(fixture!);
    try {
      const callback = await injectProviderCallback(app, {
        provider_event_id: makeId("pevt"),
        provider_message_id: providerMessageId,
        type: "delivered",
        occurred_at: new Date().toISOString(),
        payload: { early: true },
      });
      expect(callback.json()).toMatchObject({ ok: true, mapped: false });

      vi.stubGlobal(
        "fetch",
        vi.fn(
          async () =>
            new Response(
              JSON.stringify({
                provider_message_id: providerMessageId,
                status: "accepted",
              }),
              { status: 200 },
            ),
        ),
      );

      await processDeliveryJob(prisma, {
        notificationId: notification.id,
        workspaceId: fixture!.workspace.id,
      });

      const updated = await prisma.notification.findUniqueOrThrow({
        where: { id: notification.id },
        include: { events: true },
      });
      expect(updated.status).toBe("delivered");
      expect(updated.events.map((event) => event.type)).toContain(
        "notification.delivered",
      );
      expect(
        await prisma.providerEvent.count({
          where: {
            provider_message_id: providerMessageId,
            notification_id: notification.id,
          },
        }),
      ).toBe(1);
    } finally {
      await app.close();
    }
  });

  it("webhook delivery success", async () => {
    const receiver = await startTestServer(200);
    try {
      const delivery = await createWebhookDelivery(fixture!, receiver.url);

      const result = await dispatchWebhook(prisma, {
        webhookDeliveryId: delivery.id,
        workspaceId: fixture!.workspace.id,
      });

      expect(result).toMatchObject({ ok: true });
      expect(receiver.requests).toHaveLength(1);
      expect(
        receiver.requests[0]!.headers["signalbridge-signature"],
      ).toBeDefined();
      const updated = await prisma.webhookDelivery.findUniqueOrThrow({
        where: { id: delivery.id },
        include: { attempts: true },
      });
      expect(updated.status).toBe("succeeded");
      expect(updated.attempts[0]!.status).toBe("succeeded");
    } finally {
      await receiver.close();
    }
  });

  it("audits webhook deliveries created from worker notification events", async () => {
    const notification = await createNotification(fixture!);
    await createWebhookEndpoint(fixture!, "https://example.com/signalbridge", [
      "notification.sent",
      "notification.delivered",
    ]);
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              provider_message_id: "sim_webhook_audit",
              status: "delivered",
            }),
            { status: 200 },
          ),
      ),
    );

    await processDeliveryJob(prisma, {
      notificationId: notification.id,
      workspaceId: fixture!.workspace.id,
    });

    const deliveries = await prisma.webhookDelivery.findMany({
      where: { workspace_id: fixture!.workspace.id },
    });
    expect(deliveries.map((delivery) => delivery.event_type).sort()).toEqual([
      "notification.delivered",
      "notification.sent",
    ]);
    const auditCount = await prisma.auditLog.count({
      where: {
        workspace_id: fixture!.workspace.id,
        action: "webhook.delivery_created",
        target_id: { in: deliveries.map((delivery) => delivery.id) },
      },
    });
    expect(auditCount).toBe(deliveries.length);
  });

  it("concurrent webhook delivery jobs create one attempt", async () => {
    const receiver = await startTestServer(200);
    try {
      const delivery = await createWebhookDelivery(fixture!, receiver.url);

      const results = await Promise.all([
        dispatchWebhook(prisma, {
          webhookDeliveryId: delivery.id,
          workspaceId: fixture!.workspace.id,
        }),
        dispatchWebhook(prisma, {
          webhookDeliveryId: delivery.id,
          workspaceId: fixture!.workspace.id,
        }),
      ]);

      expect(
        results.filter((result) => "ok" in result && result.ok).length,
      ).toBe(1);
      expect(receiver.requests).toHaveLength(1);
      expect(
        await prisma.webhookDeliveryAttempt.count({
          where: { webhook_delivery_id: delivery.id },
        }),
      ).toBe(1);
    } finally {
      await receiver.close();
    }
  });

  it("webhook 500 creates retry_scheduled", async () => {
    const receiver = await startTestServer(500);
    try {
      const delivery = await createWebhookDelivery(fixture!, receiver.url);

      const result = await dispatchWebhook(prisma, {
        webhookDeliveryId: delivery.id,
        workspaceId: fixture!.workspace.id,
      });

      expect(result).toMatchObject({ ok: false, status: 500 });
      const updated = await prisma.webhookDelivery.findUniqueOrThrow({
        where: { id: delivery.id },
        include: { attempts: true },
      });
      expect(updated.status).toBe("retry_scheduled");
      expect(updated.next_retry_at).toBeTruthy();
      expect(updated.attempts[0]!.status).toBe("failed");
    } finally {
      await receiver.close();
    }
  });

  it("webhook dispatch revalidates endpoint URL safety before sending", async () => {
    const fetchMock = vi.fn(
      async () => new Response(JSON.stringify({ ok: true }), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const delivery = await createWebhookDelivery(
      fixture!,
      "http://169.254.169.254/latest/meta-data",
    );

    const result = await dispatchWebhook(prisma, {
      webhookDeliveryId: delivery.id,
      workspaceId: fixture!.workspace.id,
    });

    expect(result).toMatchObject({ ok: false });
    expect(fetchMock).not.toHaveBeenCalled();
    const updated = await prisma.webhookDelivery.findUniqueOrThrow({
      where: { id: delivery.id },
      include: { attempts: true },
    });
    expect(updated.status).toBe("failed");
    expect(updated.next_retry_at).toBeNull();
    expect(updated.last_error).toContain("blocked address");
    expect(updated.attempts[0]!.status).toBe("failed");
  });

  it("marks disabled webhook endpoint deliveries failed without sending", async () => {
    const receiver = await startTestServer(200);
    try {
      const delivery = await createWebhookDelivery(fixture!, receiver.url);
      await prisma.webhookEndpoint.update({
        where: { id: delivery.webhook_endpoint_id },
        data: { status: "disabled" },
      });

      const result = await dispatchWebhook(prisma, {
        webhookDeliveryId: delivery.id,
        workspaceId: fixture!.workspace.id,
      });

      expect(result).toMatchObject({
        ok: false,
        error: "Webhook endpoint is disabled.",
      });
      expect(receiver.requests).toHaveLength(0);
      const updated = await prisma.webhookDelivery.findUniqueOrThrow({
        where: { id: delivery.id },
        include: { attempts: true },
      });
      expect(updated.status).toBe("failed");
      expect(updated.attempt_count).toBe(1);
      expect(updated.last_error).toBe("Webhook endpoint is disabled.");
      expect(updated.attempts[0]!.status).toBe("failed");
    } finally {
      await receiver.close();
    }
  });

  it("manual webhook replay retries a failed delivery and creates a new attempt", async () => {
    let status = 500;
    const receiver = await startTestServer(() => status);
    const app = await buildApp();
    try {
      const delivery = await createWebhookDelivery(fixture!, receiver.url);
      await dispatchWebhook(prisma, {
        webhookDeliveryId: delivery.id,
        workspaceId: fixture!.workspace.id,
      });
      status = 200;

      const replay = await app.inject({
        method: "POST",
        url: `/v1/webhook-deliveries/${delivery.id}/replay`,
        headers: { Authorization: `Bearer ${fixture!.apiKey}` },
      });
      expect(replay.statusCode).toBe(200);
      await dispatchWebhook(prisma, {
        webhookDeliveryId: delivery.id,
        workspaceId: fixture!.workspace.id,
        manualReplay: true,
      });

      const attempts = await prisma.webhookDeliveryAttempt.findMany({
        where: { webhook_delivery_id: delivery.id },
        orderBy: { attempt_number: "asc" },
      });
      expect(attempts.map((attempt) => attempt.attempt_number)).toEqual([1, 2]);
      expect(attempts.map((attempt) => attempt.status)).toEqual([
        "failed",
        "succeeded",
      ]);
      const updated = await prisma.webhookDelivery.findUniqueOrThrow({
        where: { id: delivery.id },
      });
      expect(updated.status).toBe("succeeded");
    } finally {
      await app.close();
      await receiver.close();
    }
  });

  it("rejects replay for succeeded and pending webhook deliveries", async () => {
    const receiver = await startTestServer(200);
    const app = await buildApp();
    try {
      const succeededDelivery = await createWebhookDelivery(
        fixture!,
        receiver.url,
      );
      await dispatchWebhook(prisma, {
        webhookDeliveryId: succeededDelivery.id,
        workspaceId: fixture!.workspace.id,
      });
      const pendingDelivery = await createWebhookDelivery(fixture!, receiver.url);

      const succeededReplay = await app.inject({
        method: "POST",
        url: `/v1/webhook-deliveries/${succeededDelivery.id}/replay`,
        headers: { Authorization: `Bearer ${fixture!.apiKey}` },
      });
      const pendingReplay = await app.inject({
        method: "POST",
        url: `/v1/webhook-deliveries/${pendingDelivery.id}/replay`,
        headers: { Authorization: `Bearer ${fixture!.apiKey}` },
      });

      expect(succeededReplay.statusCode).toBe(409);
      expect(pendingReplay.statusCode).toBe(409);
      expect(
        await prisma.outboxEvent.count({
          where: {
            aggregate_id: {
              in: [succeededDelivery.id, pendingDelivery.id],
            },
            payload_json: { path: ["manualReplay"], equals: true },
          },
        }),
      ).toBe(0);
    } finally {
      await app.close();
      await receiver.close();
    }
  });

  it("rejects test sends for disabled webhook endpoints", async () => {
    const receiver = await startTestServer(200);
    const app = await buildApp();
    try {
      const endpoint = await createWebhookEndpoint(fixture!, receiver.url, [
        "notification.delivered",
      ]);
      await prisma.webhookEndpoint.update({
        where: { id: endpoint.id },
        data: { status: "disabled" },
      });

      const response = await app.inject({
        method: "POST",
        url: `/v1/webhook-endpoints/${endpoint.id}/test`,
        headers: { Authorization: `Bearer ${fixture!.apiKey}` },
      });

      expect(response.statusCode).toBe(409);
      expect(receiver.requests).toHaveLength(0);
    } finally {
      await app.close();
      await receiver.close();
    }
  });

  it("reaper processes due retries", async () => {
    const notification = await createNotification(fixture!, {
      status: "retry_scheduled",
      nextRetryAt: new Date(Date.now() - 1000),
    });

    const result = await runReaperOnce(prisma);

    expect(result.dueRetries).toBeGreaterThanOrEqual(1);
    const updated = await prisma.notification.findUniqueOrThrow({
      where: { id: notification.id },
      include: { events: true },
    });
    expect(updated.status).toBe("queued");
    expect(updated.events.map((event) => event.type)).toContain(
      "notification.queued",
    );
    expect(
      await prisma.outboxEvent.count({
        where: {
          aggregate_id: notification.id,
          queue_name: QUEUES.messageDelivery,
        },
      }),
    ).toBe(1);
  });

  it("reaper handles stuck sending records", async () => {
    const notification = await createNotification(fixture!, {
      status: "sending",
      attemptCount: 1,
      updatedAt: new Date(Date.now() - 180_000),
    });

    const result = await runReaperOnce(prisma);

    expect(result.stuckSending).toBeGreaterThanOrEqual(1);
    const updated = await prisma.notification.findUniqueOrThrow({
      where: { id: notification.id },
      include: { events: true },
    });
    expect(updated.status).toBe("retry_scheduled");
    expect(updated.events.map((event) => event.type)).toContain(
      "notification.retry_scheduled",
    );
  });
});

async function startTestServer(
  status: number | (() => number),
): Promise<TestServer> {
  const requests: TestServer["requests"] = [];
  const server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk: Buffer) => {
      body += chunk.toString("utf8");
    });
    request.on("end", () => {
      const responseStatus = typeof status === "function" ? status() : status;
      requests.push({ headers: request.headers, body });
      response.writeHead(responseStatus, {
        "Content-Type": "application/json",
      });
      response.end(JSON.stringify({ ok: responseStatus < 400 }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as AddressInfo;
  return {
    server,
    url: `http://127.0.0.1:${address.port}`,
    requests,
    close: () =>
      new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      ),
  };
}

async function injectProviderCallback(
  app: Awaited<ReturnType<typeof buildApp>>,
  payload: Record<string, unknown>,
) {
  const timestamp = String(Math.floor(Date.now() / 1000));
  return app.inject({
    method: "POST",
    url: "/internal/provider-callbacks/simulator",
    headers: {
      "SignalBridge-Provider-Timestamp": timestamp,
      "SignalBridge-Provider-Signature": signWebhook(
        getTestEnv().PROVIDER_CALLBACK_SECRET,
        timestamp,
        canonicalJson(payload),
      ),
    },
    payload,
  });
}

async function createWebhookDelivery(
  fixture: TestFixture,
  url: string,
): Promise<WebhookDelivery> {
  const env = getTestEnv();
  const notification = await createNotification(fixture, {
    status: "sent",
    providerMessageId: makeId("sim"),
  });
  const event = await createNotificationEvent(
    fixture,
    notification.id,
    "notification.delivered",
  );
  const endpoint = await createWebhookEndpoint(fixture, url, [
    "notification.delivered",
  ]);
  return prisma.webhookDelivery.create({
    data: {
      id: makeId("whd"),
      workspace_id: fixture.workspace.id,
      webhook_endpoint_id: endpoint.id,
      notification_event_id: event.id,
      event_type: "notification.delivered",
      payload_json: {
        id: event.id,
        type: "notification.delivered",
        created_at: new Date().toISOString(),
        data: { message_id: notification.id, status: "delivered" },
      } as Prisma.InputJsonValue,
      status: "pending",
    },
  });
}

async function createWebhookEndpoint(
  fixture: TestFixture,
  url: string,
  subscribedEvents: string[],
) {
  const env = getTestEnv();
  return prisma.webhookEndpoint.create({
    data: {
      id: makeId("wh"),
      workspace_id: fixture.workspace.id,
      url,
      description: "Integration receiver",
      subscribed_events: subscribedEvents,
      secret_encrypted: encryptString(
        "test_webhook_secret_12345678901234567890",
        env.ENCRYPTION_KEY_BASE64,
      ),
      secret_last_four: "7890",
      status: "active",
    },
  });
}
