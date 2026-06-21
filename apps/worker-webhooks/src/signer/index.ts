import { signWebhook } from "@signalbridge/shared";

export function signedHeaders(secret: string, rawBody: string, eventId: string) {
  const timestamp = String(Math.floor(Date.now() / 1000));
  return {
    "Content-Type": "application/json",
    "SignalBridge-Event-Id": eventId,
    "SignalBridge-Timestamp": timestamp,
    "SignalBridge-Signature": signWebhook(secret, timestamp, rawBody)
  };
}
