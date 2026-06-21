import { describe, expect, it } from "vitest";
import { verifyWebhookSignature } from "@signalbridge/shared";
import { signedHeaders } from "../src/signer/index";

describe("webhook signer", () => {
  it("creates verifiable signature headers", () => {
    const raw = JSON.stringify({ id: "evt_test" });
    const headers = signedHeaders("whsec_test", raw, "evt_test");
    expect(verifyWebhookSignature("whsec_test", headers["SignalBridge-Timestamp"], raw, headers["SignalBridge-Signature"])).toBe(true);
  });
});
