import fs from "node:fs/promises";

const baseUrl = process.env.API_BASE_URL ?? "http://localhost:3000";
const receiverBaseUrl = process.env.WEBHOOK_RECEIVER_PUBLIC_URL ?? "http://localhost:4100";
const seed = JSON.parse(await fs.readFile("prisma/seed-output.json", "utf8")) as {
  api_key: string;
  order_template_id: string;
};

async function readJson<T>(response: Response): Promise<T> {
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`${response.status} ${response.statusText}: ${text}`);
  }
  return JSON.parse(text) as T;
}

async function waitFor<T>(description: string, fn: () => Promise<T | null>, timeoutMs = 30_000): Promise<T> {
  const started = Date.now();
  let lastError: unknown;
  while (Date.now() - started < timeoutMs) {
    try {
      const result = await fn();
      if (result) return result;
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`Timed out waiting for ${description}${lastError ? `: ${String(lastError)}` : ""}`);
}

const response = await fetch(`${baseUrl}/v1/messages`, {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    Authorization: `Bearer ${seed.api_key}`,
    "Idempotency-Key": `smoke-${Date.now()}`
  },
  body: JSON.stringify({
    channel: "email",
    to: "success@example.com",
    template_id: seed.order_template_id,
    template_data: { name: "Smoke", order_id: "SMOKE-1" },
    metadata: { smoke: true }
  })
});

const created = await readJson<{ id: string; status: string }>(response);
if (response.status !== 202) {
  throw new Error(`Expected 202 from create message, received ${response.status}`);
}

const detail = await waitFor("message delivery", async () => {
  const message = await readJson<{
    id: string;
    status: string;
    events: Array<{ type: string }>;
    webhook_deliveries: Array<{ status: string }>;
  }>(
    await fetch(`${baseUrl}/v1/messages/${created.id}`, {
      headers: { Authorization: `Bearer ${seed.api_key}` }
    })
  );
  return message.status === "delivered" ? message : null;
});

if (!detail.events.some((event) => event.type === "notification.delivered")) {
  throw new Error("Delivered message detail did not include notification.delivered event.");
}

await waitFor("signed webhook receiver event", async () => {
  const events = await readJson<{
    data: Array<{
      headers: { event_id?: string; signature?: string; timestamp?: string };
      body: { type?: string; data?: { message_id?: string } };
    }>;
  }>(await fetch(`${receiverBaseUrl}/events`));
  return events.data.find(
    (event) =>
      event.body?.data?.message_id === created.id &&
      Boolean(event.headers.event_id) &&
      Boolean(event.headers.signature) &&
      Boolean(event.headers.timestamp)
  ) ?? null;
});

console.log(
  JSON.stringify(
    {
      ok: true,
      message_id: created.id,
      status: detail.status,
      event_count: detail.events.length,
      webhook_delivery_count: detail.webhook_deliveries.length
    },
    null,
    2
  )
);
