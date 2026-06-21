import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { OUTBOX_EVENT_TYPES, canonicalJson, hashAddress, makeId, sha256Hex } from "@signalbridge/shared";
import { buildApp } from "../src/app";
import {
  cleanupFixture,
  createFixture,
  getTestEnv,
  injectMessage,
  integrationEnabled,
  messagePayload,
  prisma,
  type TestFixture
} from "./helpers";

describe.skipIf(!integrationEnabled)("message API integration", () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let fixture: TestFixture | null = null;

  beforeEach(async () => {
    app = await buildApp();
    await (app as unknown as { redis: { flushall: () => Promise<unknown> } }).redis.flushall();
    fixture = await createFixture();
  });

  afterEach(async () => {
    await app.close();
    await cleanupFixture(fixture);
    fixture = null;
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("POST /v1/messages happy path creates notification, events, and outbox row", async () => {
    const response = await injectMessage(app, fixture!);

    expect(response.statusCode).toBe(202);
    const body = response.json() as { id: string; status: string };
    expect(body.status).toBe("queued");

    const notification = await prisma.notification.findUniqueOrThrow({
      where: { id: body.id },
      include: { events: { orderBy: { sequence: "asc" } }, idempotency_key: true }
    });
    expect(notification.workspace_id).toBe(fixture!.workspace.id);
    expect(notification.status).toBe("queued");
    expect(notification.events.map((event) => event.type)).toEqual(["notification.accepted", "notification.queued"]);
    expect(notification.idempotency_key).toMatchObject({
      status: "completed",
      resource_type: "notification",
      resource_id: notification.id,
      response_status: 202
    });

    const outbox = await prisma.outboxEvent.findFirstOrThrow({
      where: { aggregate_id: body.id, event_type: OUTBOX_EVENT_TYPES.messageDeliveryRequested }
    });
    expect(outbox.status).toBe("pending");
    expect(outbox.queue_name).toBe("message-delivery");
  });

  it("duplicate Idempotency-Key with same body returns same message", async () => {
    const key = makeId("idem");
    const payload = messagePayload(fixture!);

    const first = await injectMessage(app, fixture!, { idempotencyKey: key, payload });
    const second = await injectMessage(app, fixture!, { idempotencyKey: key, payload });

    expect(first.statusCode).toBe(202);
    expect(second.statusCode).toBe(202);
    expect((second.json() as { id: string }).id).toBe((first.json() as { id: string }).id);
    expect(await prisma.notification.count({ where: { workspace_id: fixture!.workspace.id } })).toBe(1);
  });

  it("duplicate Idempotency-Key with different body returns 409", async () => {
    const key = makeId("idem");
    const first = await injectMessage(app, fixture!, { idempotencyKey: key });
    const conflict = await injectMessage(app, fixture!, {
      idempotencyKey: key,
      payload: messagePayload(fixture!, { metadata: { different: true } })
    });

    expect(first.statusCode).toBe(202);
    expect(conflict.statusCode).toBe(409);
    expect(conflict.json()).toMatchObject({ error: { code: "idempotency_key_conflict" } });
  });

  it("failed message creation leaves no notification, events, or delivery outbox", async () => {
    const response = await injectMessage(app, fixture!, {
      payload: messagePayload(fixture!, { template_id: makeId("tmpl") })
    });

    expect(response.statusCode).toBe(404);
    expect(response.json()).toMatchObject({ error: { code: "template_not_found" } });
    expect(await prisma.notification.count({ where: { workspace_id: fixture!.workspace.id } })).toBe(0);
    expect(await prisma.notificationEvent.count({ where: { workspace_id: fixture!.workspace.id } })).toBe(0);
    expect(await prisma.outboxEvent.count({ where: { workspace_id: fixture!.workspace.id } })).toBe(0);
    expect(
      await prisma.idempotencyKey.count({ where: { workspace_id: fixture!.workspace.id, status: "failed" } })
    ).toBe(1);
  });

  it("concurrent same Idempotency-Key creates only one message", async () => {
    const key = makeId("idem");
    const payload = messagePayload(fixture!);

    const responses = await Promise.all(
      Array.from({ length: 8 }, () => injectMessage(app, fixture!, { idempotencyKey: key, payload }))
    );

    expect(responses.map((response) => response.statusCode)).toEqual(Array(8).fill(202));
    const ids = new Set(responses.map((response) => (response.json() as { id: string }).id));
    expect(ids.size).toBe(1);
    expect(await prisma.notification.count({ where: { workspace_id: fixture!.workspace.id } })).toBe(1);
  });

  it("stale processing idempotency key is reclaimed", async () => {
    const key = makeId("idem");
    const payload = messagePayload(fixture!);
    await prisma.idempotencyKey.create({
      data: {
        id: makeId("idem"),
        workspace_id: fixture!.workspace.id,
        key,
        method: "POST",
        path: "/v1/messages",
        request_hash: sha256Hex(`POST /v1/messages ${canonicalJson(payload)}`),
        status: "processing",
        locked_until: new Date(Date.now() - 60_000),
        expires_at: new Date(Date.now() + 60_000)
      }
    });

    const response = await injectMessage(app, fixture!, { idempotencyKey: key, payload });

    expect(response.statusCode).toBe(202);
    expect(await prisma.notification.count({ where: { workspace_id: fixture!.workspace.id } })).toBe(1);
    const idempotency = await prisma.idempotencyKey.findFirstOrThrow({ where: { workspace_id: fixture!.workspace.id, key } });
    expect(idempotency.status).toBe("completed");
    expect(idempotency.resource_id).toBe((response.json() as { id: string }).id);
  });

  it("metadata_key filter is applied before pagination", async () => {
    for (let index = 0; index < 5; index += 1) {
      await injectMessage(app, fixture!, {
        idempotencyKey: makeId("idem"),
        payload: messagePayload(fixture!, { metadata: { filler: index } })
      });
    }
    const matched = await injectMessage(app, fixture!, {
      idempotencyKey: makeId("idem"),
      payload: messagePayload(fixture!, { metadata: { target_key: true } })
    });
    expect(matched.statusCode).toBe(202);

    const response = await app.inject({
      method: "GET",
      url: "/v1/messages?limit=3&metadata_key=target_key",
      headers: { Authorization: `Bearer ${fixture!.apiKey}` }
    });

    expect(response.statusCode).toBe(200);
    const body = response.json() as { data: Array<{ id: string }> };
    expect(body.data.map((message) => message.id)).toEqual([(matched.json() as { id: string }).id]);
  });

  it("suppressed recipient creates suppressed notification and no delivery outbox", async () => {
    const env = getTestEnv();
    const address = "suppressed.integration@example.com";
    await prisma.suppression.create({
      data: {
        id: makeId("sup"),
        workspace_id: fixture!.workspace.id,
        channel: "email",
        address_hash: hashAddress(address, env.API_KEY_HASH_SECRET),
        reason: "manual",
        source: "test"
      }
    });

    const response = await injectMessage(app, fixture!, {
      payload: messagePayload(fixture!, { to: address })
    });

    expect(response.statusCode).toBe(202);
    const id = (response.json() as { id: string }).id;
    const notification = await prisma.notification.findUniqueOrThrow({ where: { id }, include: { events: true } });
    expect(notification.status).toBe("suppressed");
    expect(notification.events.map((event) => event.type).sort()).toEqual(["notification.accepted", "notification.suppressed"]);
    expect(
      await prisma.outboxEvent.count({
        where: { aggregate_id: id, event_type: OUTBOX_EVENT_TYPES.messageDeliveryRequested }
      })
    ).toBe(0);
  });

  it("revoked API key cannot send", async () => {
    await prisma.apiKey.update({ where: { id: fixture!.key.id }, data: { status: "revoked", revoked_at: new Date() } });

    const response = await injectMessage(app, fixture!);

    expect(response.statusCode).toBe(401);
    expect(response.json()).toMatchObject({ error: { code: "api_key_revoked" } });
  });

  it("API key missing messages:write scope cannot send", async () => {
    await prisma.apiKey.update({ where: { id: fixture!.key.id }, data: { scopes: ["messages:read"] } });

    const response = await injectMessage(app, fixture!);

    expect(response.statusCode).toBe(403);
    expect(response.json()).toMatchObject({ error: { code: "permission_denied" } });
    expect(await prisma.notification.count({ where: { workspace_id: fixture!.workspace.id } })).toBe(0);
  });

  it("rate limit returns 429 with headers", async () => {
    const responses = [];
    for (let index = 0; index < 101; index += 1) {
      responses.push(await injectMessage(app, fixture!, { idempotencyKey: makeId("idem") }));
    }

    const limited = responses.at(-1)!;
    expect(limited.statusCode).toBe(429);
    expect(limited.headers["x-ratelimit-limit"]).toBeDefined();
    expect(limited.headers["x-ratelimit-remaining"]).toBeDefined();
    expect(limited.headers["x-ratelimit-reset"]).toBeDefined();
  });
});
