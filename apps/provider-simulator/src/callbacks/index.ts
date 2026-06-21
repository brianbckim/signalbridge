import { canonicalJson, makeId, signWebhook } from "@signalbridge/shared";
import { getEnv } from "../config/env";

export type CallbackType = "provider_accepted" | "delivered" | "bounced";

export async function sendCallback(input: {
  callbackUrl: string;
  providerMessageId: string;
  type: CallbackType;
  providerEventId?: string;
  delayMs?: number;
  payload?: Record<string, unknown>;
}) {
  const run = async () => {
    const payload = {
      provider_event_id: input.providerEventId ?? makeId("pevt"),
      provider_message_id: input.providerMessageId,
      type: input.type,
      occurred_at: new Date().toISOString(),
      payload: input.payload ?? {}
    };
    const timestamp = String(Math.floor(Date.now() / 1000));
    const raw = canonicalJson(payload);
    await fetch(input.callbackUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "SignalBridge-Provider-Timestamp": timestamp,
        "SignalBridge-Provider-Signature": signWebhook(getEnv().PROVIDER_CALLBACK_SECRET, timestamp, raw)
      },
      body: JSON.stringify(payload)
    }).catch(() => undefined);
  };
  if (input.delayMs && input.delayMs > 0) {
    setTimeout(() => void run(), input.delayMs);
  } else {
    void run();
  }
}
