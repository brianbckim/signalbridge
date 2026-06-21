import { SignalBridgeApiError } from "./errors";
import { MessagesResource } from "./messages";
import { OperationsResource } from "./operations";
import { SuppressionsResource } from "./suppressions";
import { TemplatesResource } from "./templates";
import { WebhooksResource } from "./webhooks";

export type SignalBridgeClientOptions = {
  apiKey: string;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
};

export type RequestOptions = {
  method?: string;
  body?: unknown;
  idempotencyKey?: string;
  headers?: Record<string, string>;
};

export class SignalBridgeClient {
  readonly messages = new MessagesResource(this);
  readonly templates = new TemplatesResource(this);
  readonly webhooks = new WebhooksResource(this);
  readonly suppressions = new SuppressionsResource(this);
  readonly operations = new OperationsResource(this);
  lastRequestId?: string;
  private readonly fetchImpl: typeof fetch;
  private readonly baseUrl: string;

  constructor(private readonly options: SignalBridgeClientOptions) {
    this.baseUrl = options.baseUrl ?? "http://localhost:3000";
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async request(path: string, options: RequestOptions = {}) {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.options.apiKey}`,
      ...options.headers
    };
    let body: string | undefined;
    if (options.body !== undefined) {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(options.body);
    }
    if (options.idempotencyKey) headers["Idempotency-Key"] = options.idempotencyKey;

    const response = await this.fetchImpl(`${this.baseUrl}${path}`, {
      method: options.method ?? "GET",
      headers,
      body
    });
    const text = await response.text();
    const json = text ? JSON.parse(text) : null;
    this.lastRequestId = json?.error?.request_id ?? response.headers.get("x-request-id") ?? undefined;
    if (!response.ok) {
      throw new SignalBridgeApiError(
        json?.error?.message ?? response.statusText,
        response.status,
        json?.error?.code ?? "unknown_error",
        json?.error?.request_id,
        json?.error?.details ?? {}
      );
    }
    return json;
  }
}

export { SignalBridgeApiError };
