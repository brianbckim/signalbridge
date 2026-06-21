import { describe, expect, it } from "vitest";
import { assertSafeWebhookUrl, SignalBridgeError } from "@signalbridge/shared";

describe("webhook URL safety", () => {
  it("rejects local and private IP webhook URLs when local webhooks are disabled", async () => {
    for (const url of [
      "http://localhost:4100/webhooks",
      "http://127.0.0.1:4100/webhooks",
      "http://2130706433/webhooks",
      "http://0x7f000001/webhooks",
      "http://0177.0.0.1/webhooks",
      "http://127.1/webhooks",
      "http://10.0.0.10/webhooks",
      "http://172.16.0.10/webhooks",
      "http://192.168.1.10/webhooks",
      "http://169.254.1.10/webhooks",
      "http://[::1]:4100/webhooks",
      "http://[fd00::1]/webhooks",
      "http://[::ffff:127.0.0.1]/webhooks",
    ]) {
      await expect(assertSafeWebhookUrl(url, false), url).rejects.toThrow(
        SignalBridgeError,
      );
    }
  });

  it("allows local webhook URLs when the local development flag is enabled", async () => {
    await expect(
      assertSafeWebhookUrl("http://127.0.0.1:4100/webhooks", true),
    ).resolves.toBeUndefined();
  });

  it("always rejects metadata, unspecified, multicast, and link-local webhook URLs", async () => {
    for (const url of [
      "http://0.0.0.0:4100/webhooks",
      "http://169.254.169.254/latest/meta-data",
      "http://2852039166/latest/meta-data",
      "http://0xa9fea9fe/latest/meta-data",
      "http://0251.0376.0251.0376/latest/meta-data",
      "http://224.0.0.1/webhooks",
      "http://[::]/webhooks",
      "http://[fe80::1]/webhooks",
      "http://[ff02::1]/webhooks",
      "http://[::ffff:169.254.169.254]/webhooks",
      "http://[::ffff:a9fe:a9fe]/webhooks",
    ]) {
      await expect(assertSafeWebhookUrl(url, true), url).rejects.toThrow(
        SignalBridgeError,
      );
    }
  });

  it("allows public https webhook URLs", async () => {
    await expect(
      assertSafeWebhookUrl("https://1.1.1.1/signalbridge", false),
    ).resolves.toBeUndefined();
  });
});
