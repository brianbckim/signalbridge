import type { SignalBridgeClient } from "./client";

export type CreateWebhookInput = {
  url: string;
  description?: string;
  subscribedEvents: string[];
};

export type UpdateWebhookInput = Partial<CreateWebhookInput> & {
  status?: "active" | "disabled";
  rotateSecret?: boolean;
};

export class WebhooksResource {
  constructor(private readonly client: SignalBridgeClient) {}

  list() {
    return this.client.request("/v1/webhook-endpoints");
  }

  create(input: CreateWebhookInput) {
    return this.client.request("/v1/webhook-endpoints", {
      method: "POST",
      body: webhookBody(input)
    });
  }

  retrieve(id: string) {
    return this.client.request(`/v1/webhook-endpoints/${id}`);
  }

  update(id: string, input: UpdateWebhookInput) {
    return this.client.request(`/v1/webhook-endpoints/${id}`, {
      method: "PATCH",
      body: {
        ...webhookBody(input),
        status: input.status,
        rotate_secret: input.rotateSecret
      }
    });
  }

  delete(id: string) {
    return this.client.request(`/v1/webhook-endpoints/${id}`, { method: "DELETE" });
  }

  test(id: string) {
    return this.client.request(`/v1/webhook-endpoints/${id}/test`, { method: "POST" });
  }

  deliveries(params: Record<string, string | number | undefined> = {}) {
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined) search.set(key, String(value));
    }
    const suffix = search.toString() ? `?${search}` : "";
    return this.client.request(`/v1/webhook-deliveries${suffix}`);
  }

  delivery(id: string) {
    return this.client.request(`/v1/webhook-deliveries/${id}`);
  }

  replayDelivery(id: string) {
    return this.client.request(`/v1/webhook-deliveries/${id}/replay`, { method: "POST" });
  }
}

function webhookBody(input: Partial<CreateWebhookInput>) {
  return {
    url: input.url,
    description: input.description,
    subscribed_events: input.subscribedEvents
  };
}
