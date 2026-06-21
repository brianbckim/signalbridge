# Webhook Guide

## Event Types

- `notification.accepted`
- `notification.queued`
- `notification.suppressed`
- `notification.sending`
- `notification.provider_accepted`
- `notification.sent`
- `notification.delivered`
- `notification.bounced`
- `notification.retry_scheduled`
- `notification.failed`
- `notification.dead_lettered`
- `notification.canceled`
- `notification.late_provider_event_received`

## Payload

```json
{
  "id": "evt_...",
  "type": "notification.delivered",
  "created_at": "<ISO-8601 timestamp>",
  "data": {
    "message_id": "msg_...",
    "status": "delivered",
    "metadata": {}
  }
}
```

## Signature Verification

SignalBridge sends:

- `SignalBridge-Event-Id`
- `SignalBridge-Timestamp`
- `SignalBridge-Signature`

Compute `HMAC_SHA256(secret, timestamp + "." + raw_body)`. Compare with `SignalBridge-Signature` using timing-safe comparison.

## Replay Prevention

Reject timestamps outside a short tolerance, such as five minutes. Store processed event IDs if the receiver must enforce exactly-once side effects.

## Retry Behavior

Non-2xx responses and network errors are retried with exponential backoff and jitter. After the configured maximum attempts, the delivery is marked `failed`. Manual replay creates new outbox work for the same delivery only when the delivery is `failed` or `retry_scheduled` and its endpoint is active. Replay requests for `pending`, `sending`, or `succeeded` deliveries return `409`.

Disabled endpoints do not send test events. If a queued delivery is claimed after its endpoint has been disabled, the webhook worker records one failed attempt, marks the delivery `failed` with `Webhook endpoint is disabled.`, and does not send an outbound HTTP request.

## Example Receiver

See `apps/webhook-receiver-demo/src/verifier/index.ts` for timestamp and HMAC verification.
