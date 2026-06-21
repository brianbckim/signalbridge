import type { SignalBridgeClient } from "./client";

export type CreateMessageInput = {
  channel: "email";
  to: string;
  templateId: string;
  templateData?: Record<string, unknown>;
  metadata?: Record<string, unknown>;
  idempotencyKey: string;
};

export class MessagesResource {
  constructor(private readonly client: SignalBridgeClient) {}

  create(input: CreateMessageInput) {
    return this.client.request("/v1/messages", {
      method: "POST",
      idempotencyKey: input.idempotencyKey,
      body: {
        channel: input.channel,
        to: input.to,
        template_id: input.templateId,
        template_data: input.templateData ?? {},
        metadata: input.metadata ?? {}
      }
    });
  }

  retrieve(messageId: string) {
    return this.client.request(`/v1/messages/${messageId}`);
  }

  events(messageId: string) {
    return this.client.request(`/v1/messages/${messageId}/events`);
  }

  cancel(messageId: string) {
    return this.client.request(`/v1/messages/${messageId}/cancel`, { method: "POST" });
  }

  list(params: Record<string, string | number | undefined> = {}) {
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined) search.set(key, String(value));
    }
    const suffix = search.toString() ? `?${search}` : "";
    return this.client.request(`/v1/messages${suffix}`);
  }
}
