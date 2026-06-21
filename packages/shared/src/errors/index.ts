export type ErrorCode =
  | "invalid_request"
  | "authentication_required"
  | "api_key_invalid"
  | "api_key_revoked"
  | "permission_denied"
  | "idempotency_key_conflict"
  | "idempotency_key_failed"
  | "request_in_progress"
  | "rate_limit_exceeded"
  | "quota_exceeded"
  | "template_not_found"
  | "template_render_failed"
  | "recipient_suppressed"
  | "message_not_cancelable"
  | "webhook_signature_invalid"
  | "provider_callback_unauthenticated"
  | "rate_limiter_unavailable"
  | "resource_not_found"
  | "internal_error";

export class SignalBridgeError extends Error {
  constructor(
    public readonly code: ErrorCode,
    message: string,
    public readonly statusCode = 400,
    public readonly details: Record<string, unknown> = {}
  ) {
    super(message);
  }
}

export function errorResponse(
  code: ErrorCode,
  message: string,
  requestId: string,
  details: Record<string, unknown> = {}
) {
  return {
    error: {
      code,
      message,
      request_id: requestId,
      docs_url: `/docs/errors/${code}`,
      details
    }
  };
}
