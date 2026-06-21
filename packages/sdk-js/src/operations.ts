import type { SignalBridgeClient } from "./client";

export class OperationsResource {
  constructor(private readonly client: SignalBridgeClient) {}

  health() {
    return this.client.request("/v1/operations/health");
  }

  queues() {
    return this.client.request("/v1/operations/queues");
  }

  workers() {
    return this.client.request("/v1/operations/workers");
  }

  deadLetters() {
    return this.client.request("/v1/operations/dead-letters");
  }
}
