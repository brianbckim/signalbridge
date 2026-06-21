export type Channel = "email";
export type NotificationStatus =
  | "accepted"
  | "queued"
  | "sending"
  | "sent"
  | "delivered"
  | "retry_scheduled"
  | "failed"
  | "suppressed"
  | "dead_lettered"
  | "canceled";

export type ProviderErrorClass = "transient" | "permanent" | "rate_limited" | "timeout" | "unknown";

export type ProviderSendResult =
  | {
      ok: true;
      providerMessageId: string;
      acceptedAt: string;
      deliveredImmediately?: boolean;
    }
  | {
      ok: false;
      errorClass: ProviderErrorClass;
      errorCode: string;
      retryAfterSeconds?: number;
      message: string;
    };

export type Role = "owner" | "admin" | "developer" | "viewer";
