import { lookup } from "node:dns/promises";
import net from "node:net";
import { SignalBridgeError } from "../errors/index";

export type WebhookDnsLookup = (
  hostname: string,
  options: { all: true; verbatim?: boolean },
) => Promise<Array<{ address: string; family?: number }>>;

export type SafeWebhookAddress = {
  address: string;
  family: 4 | 6;
};

export type ResolvedWebhookUrl = {
  url: URL;
  hostname: string;
  addresses: SafeWebhookAddress[];
};

const defaultDnsLookup: WebhookDnsLookup = async (hostname, options) =>
  lookup(hostname, options);

export async function assertSafeWebhookUrl(
  urlString: string,
  allowLocal = false,
) {
  await resolveSafeWebhookUrl(urlString, allowLocal);
}

export async function resolveSafeWebhookUrl(
  urlString: string,
  allowLocal = false,
  dnsLookup: WebhookDnsLookup = defaultDnsLookup,
): Promise<ResolvedWebhookUrl> {
  const url = parseWebhookUrl(urlString);
  if (!["http:", "https:"].includes(url.protocol)) {
    throw new SignalBridgeError(
      "invalid_request",
      "Webhook URL must use http or https.",
      400,
    );
  }
  if (url.username || url.password) {
    throw new SignalBridgeError(
      "invalid_request",
      "Webhook URLs must not include credentials.",
      400,
    );
  }
  const hostname = stripIpv6Brackets(url.hostname.toLowerCase());
  const addresses = net.isIP(hostname)
    ? [{ address: hostname, family: net.isIP(hostname) as 4 | 6 }]
    : await dnsLookup(hostname, { all: true, verbatim: false }).catch(() => {
        throw new SignalBridgeError(
          "invalid_request",
          "Webhook hostname could not be resolved.",
          400,
        );
      });
  const safeAddresses = addresses.map((entry) => normalizeAddress(entry));
  if (safeAddresses.some((entry) => isAlwaysBlockedAddress(entry.address))) {
    throw new SignalBridgeError(
      "invalid_request",
      "Webhook URL resolves to a blocked address.",
      400,
    );
  }
  if (
    !allowLocal &&
    safeAddresses.some((entry) => isPrivateAddress(entry.address))
  ) {
    throw new SignalBridgeError(
      "invalid_request",
      "Local or private webhook URLs are disabled.",
      400,
    );
  }
  return { url, hostname, addresses: safeAddresses };
}

function parseWebhookUrl(urlString: string) {
  try {
    return new URL(urlString);
  } catch {
    throw new SignalBridgeError(
      "invalid_request",
      "Webhook URL must be a valid URL.",
      400,
    );
  }
}

function normalizeAddress(entry: {
  address: string;
  family?: number;
}): SafeWebhookAddress {
  const address = stripIpv6Brackets(entry.address.toLowerCase());
  const family = entry.family ?? net.isIP(address);
  const normalizedFamily = family === 4 || family === 6 ? family : null;
  if (!normalizedFamily) {
    throw new SignalBridgeError(
      "invalid_request",
      "Webhook hostname resolved to an invalid address.",
      400,
    );
  }
  return { address, family: normalizedFamily };
}

function stripIpv6Brackets(host: string) {
  return host.startsWith("[") && host.endsWith("]") ? host.slice(1, -1) : host;
}

function isPrivateAddress(address: string): boolean {
  const normalized = stripIpv6Brackets(address.toLowerCase());
  const mapped = ipv4MappedAddress(normalized);
  if (mapped) {
    return isAlwaysBlockedAddress(mapped) || isPrivateAddress(mapped);
  }
  if (net.isIPv4(normalized)) {
    const parts = normalized.split(".").map((part) => Number(part));
    const [a = 0, b = 0] = parts;
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && (b === 0 || b === 168)) ||
      (a === 198 && (b === 18 || b === 19))
    );
  }
  if (net.isIPv6(normalized)) {
    return (
      normalized === "::1" ||
      normalized === "::" ||
      normalized.startsWith("fc") ||
      normalized.startsWith("fd") ||
      normalized.startsWith("fe8") ||
      normalized.startsWith("fe9") ||
      normalized.startsWith("fea") ||
      normalized.startsWith("feb")
    );
  }
  return false;
}

function isAlwaysBlockedAddress(address: string): boolean {
  const normalized = stripIpv6Brackets(address.toLowerCase());
  const mapped = ipv4MappedAddress(normalized);
  if (mapped) return isAlwaysBlockedAddress(mapped);
  if (net.isIPv4(normalized)) {
    const parts = normalized.split(".").map((part) => Number(part));
    const [a = 0, b = 0] = parts;
    return a === 0 || (a === 169 && b === 254) || a >= 224;
  }
  if (net.isIPv6(normalized)) {
    return (
      normalized === "::" ||
      normalized.startsWith("fe8") ||
      normalized.startsWith("fe9") ||
      normalized.startsWith("fea") ||
      normalized.startsWith("feb") ||
      normalized.startsWith("ff")
    );
  }
  return false;
}

function ipv4MappedAddress(address: string): string | null {
  const normalized = stripIpv6Brackets(address.toLowerCase());
  const mappedPrefixes = ["::ffff:", "0:0:0:0:0:ffff:"];
  const prefix = mappedPrefixes.find((candidate) =>
    normalized.startsWith(candidate),
  );
  if (!prefix) return null;
  const suffix = normalized.slice(prefix.length);
  if (net.isIPv4(suffix)) return suffix;
  const groups = suffix.split(":");
  if (groups.length !== 2) return null;
  const [highGroup, lowGroup] = groups as [string, string];
  if (![highGroup, lowGroup].every((group) => /^[0-9a-f]{1,4}$/.test(group)))
    return null;
  const high = Number.parseInt(highGroup, 16);
  const low = Number.parseInt(lowGroup, 16);
  if (high > 0xffff || low > 0xffff) return null;
  return [high >> 8, high & 0xff, low >> 8, low & 0xff].join(".");
}
