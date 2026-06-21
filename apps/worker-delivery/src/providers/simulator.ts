import type { ProviderSendResult } from "@signalbridge/shared";
import { getEnv } from "../config/env";

export type SendEmailInput = {
  to: string;
  subject: string;
  body: string;
  metadata: Record<string, unknown>;
  idempotencyKey: string;
};

export async function sendWithProviderSimulator(input: SendEmailInput): Promise<ProviderSendResult> {
  const env = getEnv();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), env.PROVIDER_TIMEOUT_MS);
  try {
    const response = await fetch(`${env.PROVIDER_SIMULATOR_URL}/provider/send-email`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify({
        to: input.to,
        subject: input.subject,
        body: input.body,
        metadata: input.metadata,
        callback_url: `${env.API_BASE_URL}/internal/provider-callbacks/simulator`,
        idempotency_key: input.idempotencyKey
      })
    });
    const text = await response.text();
    const json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
    if (response.ok) {
      return {
        ok: true,
        providerMessageId: String(json.provider_message_id),
        acceptedAt: new Date().toISOString(),
        deliveredImmediately: json.status === "delivered"
      };
    }
    const errorClass =
      response.status === 429
        ? "rate_limited"
        : response.status >= 500
          ? "transient"
          : response.status === 408
            ? "timeout"
            : "permanent";
    return {
      ok: false,
      errorClass,
      errorCode: String(json.error_code ?? response.status),
      retryAfterSeconds: Number(json.retry_after_seconds ?? 0) || undefined,
      message: String(json.message ?? response.statusText)
    };
  } catch (error) {
    return {
      ok: false,
      errorClass: "timeout",
      errorCode: "provider_timeout",
      message: error instanceof Error ? error.message : "Provider request timed out"
    };
  } finally {
    clearTimeout(timeout);
  }
}
