import { describe, expect, it } from "vitest";
import { signWebhook } from "@signalbridge/shared";
import { verifySignalBridgeWebhook } from "../src/verifier/index";

describe("webhook receiver verifier", () => {
  it("rejects replay outside tolerance", () => {
    const rawBody = "{}";
    const timestamp = "1";
    const signature = signWebhook("secret", timestamp, rawBody);
    expect(verifySignalBridgeWebhook({ secret: "secret", timestamp, signature, rawBody })).toMatchObject({
      ok: false,
      reason: "timestamp_outside_tolerance"
    });
  });

  it("verifies HMAC over the exact raw body", () => {
    const rawBody = "{\"id\":\"evt_1\",\"data\":{\"message_id\":\"msg_1\"}}";
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = signWebhook("secret", timestamp, rawBody);

    expect(verifySignalBridgeWebhook({ secret: "secret", timestamp, signature, rawBody })).toMatchObject({ ok: true });
    expect(
      verifySignalBridgeWebhook({
        secret: "secret",
        timestamp,
        signature,
        rawBody: JSON.stringify(JSON.parse(rawBody), null, 2)
      })
    ).toMatchObject({ ok: false, reason: "signature_mismatch" });
  });

  it("accepts valid current signatures", () => {
    const rawBody = "{}";
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = signWebhook("secret", timestamp, rawBody);
    expect(verifySignalBridgeWebhook({ secret: "secret", timestamp, signature, rawBody })).toMatchObject({ ok: true });
  });
});
