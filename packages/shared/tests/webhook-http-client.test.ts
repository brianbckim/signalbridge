import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import {
  sendSafeWebhookRequest,
  SignalBridgeError,
  type WebhookDnsLookup,
} from "../src";

describe("safe webhook HTTP client", () => {
  let server: Server | null = null;

  afterEach(async () => {
    if (!server) return;
    await new Promise<void>((resolve, reject) =>
      server!.close((error) => (error ? reject(error) : resolve())),
    );
    server = null;
  });

  it("sends using the DNS result validated immediately before the request", async () => {
    const requests: Array<{
      host: string | undefined;
      url: string | undefined;
    }> = [];
    server = createServer((request, response) => {
      requests.push({ host: request.headers.host, url: request.url });
      response.writeHead(202, { "Content-Type": "text/plain" });
      response.end("accepted-response");
    });
    await new Promise<void>((resolve) =>
      server!.listen(0, "127.0.0.1", resolve),
    );
    const { port } = server.address() as AddressInfo;
    const dnsLookup: WebhookDnsLookup = async (hostname) => {
      expect(hostname).toBe("receiver.test");
      return [{ address: "127.0.0.1", family: 4 }];
    };

    const response = await sendSafeWebhookRequest(
      `http://receiver.test:${port}/hooks/signalbridge?source=test`,
      {
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ok: true }),
        allowLocal: true,
        maxResponseBytes: 8,
        dnsLookup,
      },
    );

    expect(response).toMatchObject({
      ok: true,
      status: 202,
      body: "accepted",
    });
    expect(requests).toEqual([
      {
        host: `receiver.test:${port}`,
        url: "/hooks/signalbridge?source=test",
      },
    ]);
  });

  it("blocks a private DNS result before opening a socket", async () => {
    let received = false;
    server = createServer((_request, response) => {
      received = true;
      response.end("should not be reached");
    });
    await new Promise<void>((resolve) =>
      server!.listen(0, "127.0.0.1", resolve),
    );
    const { port } = server.address() as AddressInfo;

    await expect(
      sendSafeWebhookRequest(`http://receiver.test:${port}/hooks`, {
        headers: { "Content-Type": "application/json" },
        body: "{}",
        dnsLookup: async () => [{ address: "127.0.0.1", family: 4 }],
      }),
    ).rejects.toThrow(SignalBridgeError);
    expect(received).toBe(false);
  });
});
