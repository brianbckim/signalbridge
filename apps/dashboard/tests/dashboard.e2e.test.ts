import fs from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { PrismaClient } from "@prisma/client";
import { expect, test, type Page } from "@playwright/test";

const dashboardBaseUrl =
  process.env.DASHBOARD_BASE_URL ?? "http://localhost:5173";
const apiBaseUrl = process.env.API_BASE_URL ?? "http://localhost:3000";
const prisma = new PrismaClient();

test.afterAll(async () => {
  await prisma.$disconnect();
});

type SeedOutput = {
  api_key: string;
  order_template_id: string;
  dashboard: { email: string; password: string };
};

async function seedOutput(): Promise<SeedOutput> {
  return JSON.parse(
    await fs.readFile("prisma/seed-output.json", "utf8"),
  ) as SeedOutput;
}

async function createDeliveredMessage() {
  const seed = await seedOutput();
  const created = await apiFetch<{ id: string }>("/v1/messages", seed.api_key, {
    method: "POST",
    headers: { "Idempotency-Key": `e2e-${Date.now()}` },
    body: JSON.stringify({
      channel: "email",
      to: "success@example.com",
      template_id: seed.order_template_id,
      template_data: { name: "E2E", order_id: "E2E-1" },
      metadata: { e2e: true },
    }),
  });
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    const detail = await apiFetch<{
      id: string;
      status: string;
      events: Array<{ type: string }>;
    }>(`/v1/messages/${created.id}`, seed.api_key);
    if (detail.status === "delivered") return detail;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`Timed out waiting for delivered message ${created.id}`);
}

async function createMessage(
  apiKey: string,
  templateId: string,
  marker: string,
) {
  return apiFetch<{ id: string }>("/v1/messages", apiKey, {
    method: "POST",
    headers: { "Idempotency-Key": `e2e-${marker}-${Date.now()}` },
    body: JSON.stringify({
      channel: "email",
      to: "success@example.com",
      template_id: templateId,
      template_data: { name: "E2E", order_id: marker },
      metadata: { e2e: true, marker },
    }),
  });
}

async function waitForMessage(apiKey: string, id: string, status: string) {
  const deadline = Date.now() + 45_000;
  while (Date.now() < deadline) {
    const detail = await apiFetch<{
      id: string;
      status: string;
      events: Array<{ type: string }>;
      webhook_deliveries: Array<{
        id: string;
        endpoint_url: string;
        status: string;
      }>;
    }>(`/v1/messages/${id}`, apiKey);
    if (detail.status === status) return detail;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`Timed out waiting for message ${id} to become ${status}`);
}

async function waitForWebhookDelivery(
  apiKey: string,
  messageId: string,
  endpointUrl: string,
  status: string,
) {
  const deadline = Date.now() + 45_000;
  while (Date.now() < deadline) {
    const detail = await waitForMessage(apiKey, messageId, "delivered");
    const delivery = detail.webhook_deliveries.find(
      (candidate) =>
        candidate.endpoint_url === endpointUrl && candidate.status === status,
    );
    if (delivery) return delivery;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(
    `Timed out waiting for webhook delivery for ${messageId} to become ${status}`,
  );
}

async function waitForWebhookDeliveryDetail(
  apiKey: string,
  deliveryId: string,
  status: string,
) {
  const deadline = Date.now() + 45_000;
  while (Date.now() < deadline) {
    const detail = await apiFetch<{
      id: string;
      status: string;
      attempts: Array<{ status: string }>;
    }>(`/v1/webhook-deliveries/${deliveryId}`, apiKey);
    if (detail.status === status) return detail;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(
    `Timed out waiting for webhook delivery ${deliveryId} to become ${status}`,
  );
}

async function cleanupWebhookEndpoint(
  apiKey: string,
  endpointUrl: string,
  endpointId?: string,
) {
  const id =
    endpointId ??
    (
      await apiFetch<{ data: Array<{ id: string; url: string }> }>(
        "/v1/webhook-endpoints",
        apiKey,
      )
    ).data.find((endpoint) => endpoint.url === endpointUrl)?.id;
  if (!id) return;
  try {
    await apiFetch(`/v1/webhook-endpoints/${id}`, apiKey, { method: "DELETE" });
  } finally {
    await prisma.webhookEndpoint.deleteMany({ where: { id } });
  }
}

async function apiFetch<T>(
  path: string,
  apiKey: string,
  options: RequestInit = {},
): Promise<T> {
  const response = await fetch(`${apiBaseUrl}${path}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
      ...(options.headers ?? {}),
    },
  });
  const text = await response.text();
  if (!response.ok)
    throw new Error(`${response.status} ${response.statusText}: ${text}`);
  return JSON.parse(text) as T;
}

test("dashboard login E2E", async ({ page }) => {
  const seed = await seedOutput();
  await page.goto(`${dashboardBaseUrl}/login`);
  await page.getByLabel("Email").fill(seed.dashboard.email);
  await page.getByLabel("Password").fill(seed.dashboard.password);
  await page.getByRole("button", { name: "Log in" }).click();

  await expect(page.getByRole("heading", { name: "Overview" })).toBeVisible();
  await expect(page.getByText(seed.dashboard.email)).toBeVisible();
});

test("dashboard message detail timeline E2E", async ({ page }) => {
  const seed = await seedOutput();
  const message = await createDeliveredMessage();

  await page.goto(`${dashboardBaseUrl}/login`);
  await page.getByLabel("Email").fill(seed.dashboard.email);
  await page.getByLabel("Password").fill(seed.dashboard.password);
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page.getByRole("heading", { name: "Overview" })).toBeVisible();
  await page.goto(`${dashboardBaseUrl}/messages/${message.id}`);

  await expect(
    page.getByRole("heading", { name: "Message Detail" }),
  ).toBeVisible();
  await expect(page.getByText("Event Timeline")).toBeVisible();
  await expect(page.getByText("notification.delivered")).toBeVisible();
  await expect(page.locator(".jsonCell").first()).toHaveAttribute(
    "title",
    new RegExp(message.id),
  );
});

test("dashboard template, API key, message timeline, webhook failure and replay E2E", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const seed = await seedOutput();
  const webhookReceiver = await startE2eWebhookReceiver();
  const templateName = `E2E Template ${Date.now()}`;
  const keyName = `E2E Key ${Date.now()}`;
  const endpointUrl = `http://host.docker.internal:${webhookReceiver.port}/signalbridge`;
  let rawKey: string | undefined;
  let createdEndpointId: string | undefined;

  try {
    await page.goto(`${dashboardBaseUrl}/login`);
    await page.getByLabel("Email").fill(seed.dashboard.email);
    await page.getByLabel("Password").fill(seed.dashboard.password);
    await page.getByRole("button", { name: "Log in" }).click();
    await expect(page.getByRole("heading", { name: "Overview" })).toBeVisible();

    await page.goto(`${dashboardBaseUrl}/templates`);
    await page.locator('input[placeholder="Name"]').fill(templateName);
    await page
      .locator('input[placeholder="Subject template"]')
      .fill("Portfolio {{order_id}}");
    await page
      .locator('textarea[placeholder="Body template"]')
      .fill("Hello {{name}}, order {{order_id}} is ready.");
    await page.getByRole("button", { name: "Create" }).click();
    await expect(
      page.locator("tbody tr", { hasText: templateName }).first(),
    ).toBeVisible();

    await page.goto(`${dashboardBaseUrl}/api-keys`);
    await page.locator('input[placeholder="Key name"]').fill(keyName);
    await page.getByRole("button", { name: "Create" }).click();
    rawKey = (await page.locator(".secretOnce code").textContent())?.trim();
    expect(rawKey).toMatch(/^sb_test_/);

    const templates = await apiFetch<{
      data: Array<{ id: string; name: string }>;
    }>("/v1/templates", rawKey!);
    const template = templates.data.find(
      (candidate) => candidate.name === templateName,
    );
    expect(template).toBeTruthy();

    const timelineMessage = await createMessage(
      rawKey!,
      template!.id,
      "timeline",
    );
    await waitForMessage(rawKey!, timelineMessage.id, "delivered");
    await page.goto(`${dashboardBaseUrl}/messages/${timelineMessage.id}`);
    await expect(
      page.getByRole("heading", { name: "Message Detail" }),
    ).toBeVisible();
    await expect(page.getByText("Event Timeline")).toBeVisible();
    await expect(page.getByText("notification.delivered")).toBeVisible();

    await page.goto(`${dashboardBaseUrl}/webhooks`);
    await page.locator("form input").fill(endpointUrl);
    await page.getByRole("button", { name: "Create" }).click();
    await expect(page.getByText(endpointUrl)).toBeVisible();
    await expect(page.locator(".secretOnce code")).toBeVisible();
    const endpointList = await apiFetch<{
      data: Array<{ id: string; url: string }>;
    }>("/v1/webhook-endpoints", rawKey!);
    createdEndpointId = endpointList.data.find(
      (endpoint) => endpoint.url === endpointUrl,
    )?.id;
    expect(createdEndpointId).toBeTruthy();

    const webhookFailureMessage = await createMessage(
      rawKey!,
      template!.id,
      "webhook-failure",
    );
    const failedDelivery = await waitForWebhookDelivery(
      rawKey!,
      webhookFailureMessage.id,
      endpointUrl,
      "retry_scheduled",
    );
    const failedRequestCount = webhookReceiver.requests.length;
    expect(failedRequestCount).toBeGreaterThan(0);

    webhookReceiver.status = 200;
    await page.goto(`${dashboardBaseUrl}/webhooks`);
    const failedDeliveryRow = webhookDeliveryRow(page, failedDelivery.id);
    await expect(failedDeliveryRow).toBeVisible();
    await failedDeliveryRow.getByTitle("Replay").click();

    const replayed = await waitForWebhookDeliveryDetail(
      rawKey!,
      failedDelivery.id,
      "succeeded",
    );
    expect(replayed.attempts.map((attempt) => attempt.status)).toContain(
      "failed",
    );
    expect(replayed.attempts.map((attempt) => attempt.status)).toContain(
      "succeeded",
    );
    expect(webhookReceiver.requests.length).toBeGreaterThan(failedRequestCount);
  } finally {
    try {
      if (rawKey)
        await cleanupWebhookEndpoint(rawKey, endpointUrl, createdEndpointId);
    } finally {
      await webhookReceiver.close();
    }
  }
});

function webhookDeliveryRow(page: Page, deliveryId: string) {
  return page
    .locator(`code[title="${deliveryId}"]`)
    .locator("xpath=ancestor::tr");
}

async function startE2eWebhookReceiver(): Promise<{
  server: Server;
  port: number;
  status: number;
  requests: Array<{
    headers: Record<string, string | string[] | undefined>;
    body: string;
  }>;
  close: () => Promise<void>;
}> {
  const receiver = {
    server: null as unknown as Server,
    port: 0,
    status: 500,
    requests: [] as Array<{
      headers: Record<string, string | string[] | undefined>;
      body: string;
    }>,
    close: async () => undefined,
  };
  receiver.server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk: Buffer) => {
      body += chunk.toString("utf8");
    });
    request.on("end", () => {
      receiver.requests.push({ headers: request.headers, body });
      response.writeHead(receiver.status, {
        "Content-Type": "application/json",
      });
      response.end(JSON.stringify({ ok: receiver.status < 400 }));
    });
  });
  await new Promise<void>((resolve) =>
    receiver.server.listen(0, "0.0.0.0", resolve),
  );
  receiver.port = (receiver.server.address() as AddressInfo).port;
  receiver.close = () =>
    new Promise<void>((resolve, reject) =>
      receiver.server.close((error) => (error ? reject(error) : resolve())),
    );
  return receiver;
}
