import argon2 from "argon2";
import { PrismaClient, type Prisma } from "@prisma/client";
import {
  DEFAULT_SCOPES,
  encryptString,
  generateApiKey,
  hashAddress,
  hashApiKey,
  makeId,
  maskEmail,
  type NotificationStatus
} from "@signalbridge/shared";

export const integrationEnabled = Boolean(process.env.DATABASE_URL && process.env.REDIS_URL);

export const prisma = new PrismaClient();

export type TestFixture = Awaited<ReturnType<typeof createFixture>>;

export async function createFixture(options: { revoked?: boolean } = {}) {
  const suffix = makeId("tst").toLowerCase();
  const env = getTestEnv();
  const user = await prisma.user.create({
    data: {
      id: makeId("usr"),
      email: `${suffix}@example.com`,
      password_hash: await argon2.hash("password123"),
      name: "Integration Tester"
    }
  });
  const workspace = await prisma.workspace.create({
    data: {
      id: makeId("ws"),
      name: `Workspace ${suffix}`,
      slug: suffix,
      plan: "pro"
    }
  });
  await prisma.workspaceMember.create({
    data: {
      id: makeId("mem"),
      workspace_id: workspace.id,
      user_id: user.id,
      role: "owner"
    }
  });
  const { raw: apiKey, prefix } = generateApiKey();
  const key = await prisma.apiKey.create({
    data: {
      id: makeId("key"),
      workspace_id: workspace.id,
      name: "Integration key",
      key_prefix: prefix,
      key_hash: hashApiKey(apiKey, env.API_KEY_HASH_SECRET),
      scopes: [...DEFAULT_SCOPES],
      status: options.revoked ? "revoked" : "active",
      created_by: user.id,
      revoked_at: options.revoked ? new Date() : null
    }
  });
  const template = await prisma.template.create({
    data: {
      id: makeId("tmpl"),
      workspace_id: workspace.id,
      name: `Template ${suffix}`,
      channel: "email",
      subject_template: "Hello {{name}}",
      body_template: "Order {{order_id}} for {{name}} is ready.",
      status: "active",
      version: 1
    }
  });
  return { user, workspace, key, apiKey, template };
}

export async function cleanupFixture(fixture: Pick<TestFixture, "workspace"> | null | undefined) {
  if (!fixture) return;
  await prisma.providerEvent
    .deleteMany({ where: { notification: { workspace_id: fixture.workspace.id } } })
    .catch(() => undefined);
  await prisma.workspace.delete({ where: { id: fixture.workspace.id } }).catch(() => undefined);
}

export function messagePayload(fixture: TestFixture, overrides: Record<string, unknown> = {}) {
  return {
    channel: "email",
    to: "success@example.com",
    template_id: fixture.template.id,
    template_data: { name: "Tester", order_id: makeId("ord") },
    metadata: { test: true },
    ...overrides
  };
}

export async function injectMessage(
  app: { inject: (input: Record<string, unknown>) => Promise<{ statusCode: number; json: () => unknown; headers: Record<string, string | string[] | undefined> }> },
  fixture: TestFixture,
  options: { idempotencyKey?: string; payload?: Record<string, unknown> } = {}
) {
  return app.inject({
    method: "POST",
    url: "/v1/messages",
    headers: {
      Authorization: `Bearer ${fixture.apiKey}`,
      "Idempotency-Key": options.idempotencyKey ?? makeId("idem")
    },
    payload: options.payload ?? messagePayload(fixture)
  });
}

export async function createNotification(
  fixture: TestFixture,
  input: {
    recipient?: string;
    status?: NotificationStatus;
    attemptCount?: number;
    providerMessageId?: string | null;
    nextRetryAt?: Date | null;
    updatedAt?: Date;
  } = {}
) {
  const env = getTestEnv();
  const recipient = input.recipient ?? "success@example.com";
  return prisma.notification.create({
    data: {
      id: makeId("msg"),
      workspace_id: fixture.workspace.id,
      channel: "email",
      recipient_encrypted: encryptString(recipient, env.ENCRYPTION_KEY_BASE64),
      recipient_hash: hashAddress(recipient, env.API_KEY_HASH_SECRET),
      recipient_masked: maskEmail(recipient),
      template_id: fixture.template.id,
      template_version: fixture.template.version,
      rendered_subject: "Hello Tester",
      rendered_body: "Order ORD-1 for Tester is ready.",
      metadata_json: {},
      status: input.status ?? "queued",
      provider: input.providerMessageId ? "simulator" : null,
      provider_message_id: input.providerMessageId ?? null,
      attempt_count: input.attemptCount ?? 0,
      next_retry_at: input.nextRetryAt ?? null,
      updated_at: input.updatedAt
    }
  });
}

export async function createNotificationEvent(fixture: TestFixture, notificationId: string, type = "notification.delivered") {
  return prisma.notificationEvent.create({
    data: {
      id: makeId("evt"),
      workspace_id: fixture.workspace.id,
      notification_id: notificationId,
      type,
      sequence: 1,
      payload_json: { message_id: notificationId, status: "delivered" } as Prisma.InputJsonValue
    }
  });
}

export function getTestEnv() {
  const required = ["API_KEY_HASH_SECRET", "ENCRYPTION_KEY_BASE64", "DASHBOARD_JWT_SECRET", "PROVIDER_CALLBACK_SECRET"] as const;
  for (const key of required) {
    if (!process.env[key]) throw new Error(`${key} is required for integration tests.`);
  }
  return {
    API_KEY_HASH_SECRET: process.env.API_KEY_HASH_SECRET!,
    ENCRYPTION_KEY_BASE64: process.env.ENCRYPTION_KEY_BASE64!,
    DASHBOARD_JWT_SECRET: process.env.DASHBOARD_JWT_SECRET!,
    PROVIDER_CALLBACK_SECRET: process.env.PROVIDER_CALLBACK_SECRET!
  };
}
