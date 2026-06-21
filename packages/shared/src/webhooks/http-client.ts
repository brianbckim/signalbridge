import http from "node:http";
import https from "node:https";
import net, { type LookupFunction } from "node:net";
import {
  resolveSafeWebhookUrl,
  type ResolvedWebhookUrl,
  type SafeWebhookAddress,
  type WebhookDnsLookup,
} from "./url-safety";

export type SafeWebhookRequestOptions = {
  method?: "POST";
  headers: Record<string, string>;
  body: string;
  allowLocal?: boolean;
  timeoutMs?: number;
  maxResponseBytes?: number;
  dnsLookup?: WebhookDnsLookup;
};

export type SafeWebhookResponse = {
  ok: boolean;
  status: number;
  body: string;
};

export async function sendSafeWebhookRequest(
  urlString: string,
  options: SafeWebhookRequestOptions,
): Promise<SafeWebhookResponse> {
  const resolved = await resolveSafeWebhookUrl(
    urlString,
    options.allowLocal ?? false,
    options.dnsLookup,
  );
  return sendPinnedRequest(resolved, options);
}

function sendPinnedRequest(
  resolved: ResolvedWebhookUrl,
  options: SafeWebhookRequestOptions,
): Promise<SafeWebhookResponse> {
  const transport = resolved.url.protocol === "https:" ? https : http;
  const timeoutMs = options.timeoutMs ?? 5000;
  const maxResponseBytes = options.maxResponseBytes ?? 1000;
  const headers = {
    ...options.headers,
    "Content-Length": Buffer.byteLength(options.body).toString(),
  };
  const requestOptions: http.RequestOptions = {
    protocol: resolved.url.protocol,
    hostname: resolved.hostname,
    port: resolved.url.port,
    path: `${resolved.url.pathname}${resolved.url.search}`,
    method: options.method ?? "POST",
    headers,
    lookup: createPinnedLookup(resolved),
    timeout: timeoutMs,
  };

  return new Promise((resolve, reject) => {
    const request = transport.request(requestOptions, (response) => {
      const chunks: Buffer[] = [];
      let captured = 0;
      response.on("data", (chunk: Buffer) => {
        if (captured >= maxResponseBytes) return;
        const remaining = maxResponseBytes - captured;
        const capturedChunk =
          chunk.length > remaining ? chunk.subarray(0, remaining) : chunk;
        chunks.push(capturedChunk);
        captured += capturedChunk.length;
      });
      response.on("end", () => {
        resolve({
          ok:
            response.statusCode !== undefined &&
            response.statusCode >= 200 &&
            response.statusCode < 300,
          status: response.statusCode ?? 0,
          body: Buffer.concat(chunks).toString("utf8"),
        });
      });
      response.on("error", reject);
    });
    const timer = setTimeout(() => {
      request.destroy(new Error("Webhook request timed out."));
    }, timeoutMs);
    timer.unref();
    request.on("error", reject);
    request.on("close", () => clearTimeout(timer));
    request.write(options.body);
    request.end();
  });
}

function createPinnedLookup(resolved: ResolvedWebhookUrl): LookupFunction {
  const pinnedLookup: LookupFunction = (hostname, options, callback) => {
    if (normalizeHostname(hostname) !== resolved.hostname) {
      callback(new Error("Unexpected webhook lookup hostname."), "", 0);
      return;
    }
    const candidates = addressesForFamily(
      resolved.addresses,
      requestedFamily(options.family),
    );
    if (candidates.length === 0) {
      callback(
        new Error("No safe webhook address matched the requested family."),
        "",
        0,
      );
      return;
    }
    if (options.all) {
      callback(null, candidates);
      return;
    }
    const [first] = candidates as [SafeWebhookAddress, ...SafeWebhookAddress[]];
    callback(null, first.address, first.family);
  };
  return pinnedLookup;
}

function addressesForFamily(addresses: SafeWebhookAddress[], family?: number) {
  if (family === 4 || family === 6) {
    return addresses.filter((address) => address.family === family);
  }
  return addresses;
}

function requestedFamily(family?: number | string) {
  if (family === 4 || family === "IPv4") return 4;
  if (family === 6 || family === "IPv6") return 6;
  return undefined;
}

function normalizeHostname(hostname: string) {
  const normalized = hostname.toLowerCase();
  const withoutBrackets =
    normalized.startsWith("[") && normalized.endsWith("]")
      ? normalized.slice(1, -1)
      : normalized;
  if (net.isIP(withoutBrackets)) return withoutBrackets;
  return withoutBrackets;
}
