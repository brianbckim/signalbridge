import crypto from "node:crypto";

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const object = value as Record<string, unknown>;
  return `{${Object.keys(object)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonicalJson(object[key])}`)
    .join(",")}}`;
}

export function sha256Hex(input: string): string {
  return crypto.createHash("sha256").update(input).digest("hex");
}

export function hmacSha256Hex(secret: string, input: string): string {
  return crypto.createHmac("sha256", secret).update(input).digest("hex");
}

export function timingSafeEqualHex(a: string, b: string): boolean {
  const left = Buffer.from(a, "hex");
  const right = Buffer.from(b, "hex");
  if (left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

export function randomToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString("base64url");
}

export function generateApiKey(): { raw: string; prefix: string } {
  const raw = `sb_test_${randomToken(32)}`;
  return { raw, prefix: raw.slice(0, 16) };
}

export function hashApiKey(raw: string, secret: string): string {
  return hmacSha256Hex(secret, raw);
}

export function hashAddress(address: string, secret: string): string {
  return hmacSha256Hex(secret, normalizeAddress(address));
}

export function normalizeAddress(address: string): string {
  return address.trim().toLowerCase();
}

export function maskEmail(address: string): string {
  const [name = "", domain = ""] = normalizeAddress(address).split("@");
  const maskedName = name.length <= 2 ? `${name[0] ?? "*"}*` : `${name.slice(0, 2)}***`;
  const [domainName = "", tld = ""] = domain.split(".");
  const maskedDomain = domainName.length <= 2 ? `${domainName[0] ?? "*"}*` : `${domainName.slice(0, 2)}***`;
  return `${maskedName}@${maskedDomain}.${tld || "***"}`;
}

function keyFromBase64(base64: string): Buffer {
  const key = Buffer.from(base64, "base64");
  if (key.length !== 32) {
    return crypto.createHash("sha256").update(base64).digest();
  }
  return key;
}

export function encryptString(plaintext: string, base64Key: string): string {
  const key = keyFromBase64(base64Key);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString("base64url")}.${tag.toString("base64url")}.${ciphertext.toString("base64url")}`;
}

export function decryptString(encrypted: string, base64Key: string): string {
  const [ivRaw, tagRaw, bodyRaw] = encrypted.split(".");
  if (!ivRaw || !tagRaw || !bodyRaw) throw new Error("Invalid encrypted payload");
  const key = keyFromBase64(base64Key);
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(ivRaw, "base64url"));
  decipher.setAuthTag(Buffer.from(tagRaw, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(bodyRaw, "base64url")), decipher.final()]).toString("utf8");
}

export function signWebhook(secret: string, timestamp: string, rawBody: string): string {
  return `v1=${hmacSha256Hex(secret, `${timestamp}.${rawBody}`)}`;
}

export function verifyWebhookSignature(secret: string, timestamp: string, rawBody: string, signature: string): boolean {
  const expected = signWebhook(secret, timestamp, rawBody);
  const received = signature.startsWith("v1=") ? signature : `v1=${signature}`;
  const left = Buffer.from(expected);
  const right = Buffer.from(received);
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}
