import type { SignalBridgeClient } from "./client";

export type CreateSuppressionInput = {
  channel: "email";
  address: string;
  reason?: "manual" | "bounce" | "complaint" | "unsubscribe";
};

export class SuppressionsResource {
  constructor(private readonly client: SignalBridgeClient) {}

  list() {
    return this.client.request("/v1/suppressions");
  }

  create(input: CreateSuppressionInput) {
    return this.client.request("/v1/suppressions", {
      method: "POST",
      body: input
    });
  }

  delete(id: string) {
    return this.client.request(`/v1/suppressions/${id}`, { method: "DELETE" });
  }
}
