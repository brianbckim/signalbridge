import { describe, expect, it } from "vitest";
import { SignalBridgeApiError } from "../src/errors";
import { SignalBridgeClient } from "../src/client";

describe("SignalBridgeClient", () => {
  it("sends idempotency key and captures errors", async () => {
    const client = new SignalBridgeClient({
      apiKey: "sb_test_key",
      baseUrl: "http://example.test",
      fetchImpl: (async (_url: string, init?: RequestInit) => {
        expect((init?.headers as Record<string, string>)["Idempotency-Key"]).toBe("idem-1");
        return new Response(
          JSON.stringify({
            error: { code: "invalid_request", message: "bad", request_id: "req_1", details: {} }
          }),
          { status: 400 }
        );
      }) as typeof fetch
    });
    await expect(
      client.messages.create({
        channel: "email",
        to: "success@example.com",
        templateId: "tmpl_1",
        idempotencyKey: "idem-1"
      })
    ).rejects.toBeInstanceOf(SignalBridgeApiError);
    expect(client.lastRequestId).toBe("req_1");
  });
});
