import { describe, expect, it } from "vitest";
import {
  canonicalJson,
  decryptString,
  encryptString,
  hashAddress,
  maskEmail,
  sha256Hex,
  signWebhook,
  verifyWebhookSignature
} from "../src/crypto/index";

const key = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";

describe("crypto helpers", () => {
  it("canonicalizes request bodies for stable idempotency hashes", () => {
    const left = sha256Hex(canonicalJson({ b: 2, a: 1 }));
    const right = sha256Hex(canonicalJson({ a: 1, b: 2 }));
    expect(left).toBe(right);
  });

  it("encrypts and decrypts recipient values", () => {
    const encrypted = encryptString("customer@example.com", key);
    expect(encrypted).not.toContain("customer@example.com");
    expect(decryptString(encrypted, key)).toBe("customer@example.com");
  });

  it("hashes and masks recipients", () => {
    expect(hashAddress("Customer@Example.com", "secret")).toBe(hashAddress("customer@example.com", "secret"));
    expect(maskEmail("customer@example.com")).toBe("cu***@ex***.com");
  });

  it("signs and verifies webhook payloads", () => {
    const raw = JSON.stringify({ id: "evt_1" });
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = signWebhook("whsec_test", timestamp, raw);
    expect(verifyWebhookSignature("whsec_test", timestamp, raw, signature)).toBe(true);
    expect(verifyWebhookSignature("whsec_test", timestamp, raw, "v1=deadbeef")).toBe(false);
  });
});
