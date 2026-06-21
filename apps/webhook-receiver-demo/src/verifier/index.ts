import { verifyWebhookSignature } from "@signalbridge/shared";

export function verifySignalBridgeWebhook(input: {
  secret?: string;
  timestamp?: string;
  signature?: string;
  rawBody: string;
  toleranceSeconds?: number;
}) {
  if (!input.secret) return { ok: true };
  if (!input.timestamp || !input.signature) return { ok: false, reason: "missing_signature_headers" };
  const timestampSeconds = Number(input.timestamp);
  if (!Number.isFinite(timestampSeconds)) return { ok: false, reason: "invalid_timestamp" };
  const age = Math.abs(Math.floor(Date.now() / 1000) - timestampSeconds);
  if (age > (input.toleranceSeconds ?? 300)) return { ok: false, reason: "timestamp_outside_tolerance" };
  return verifyWebhookSignature(input.secret, input.timestamp, input.rawBody, input.signature)
    ? { ok: true }
    : { ok: false, reason: "signature_mismatch" };
}
