# Retries And DLQ

## Retryable Errors

Transient, rate-limited, timeout, and unknown provider errors are retryable.

## Non-Retryable Errors

Permanent provider errors produce `failed` notifications.

## Backoff

Default schedule:

- Attempt 2: about 30 seconds.
- Attempt 3: about 2 minutes.
- Attempt 4: about 10 minutes.
- Attempt 5: terminal dead letter for retryable failures.

Jitter is applied to reduce synchronized retries. Provider `retryAfterSeconds` is respected for rate limiting.

Provider retry attempts reuse the notification ID as the provider idempotency key. This keeps provider-side duplicate prevention stable across retries and lets deterministic retry scenarios, such as `flaky@example.com`, recover on the intended later attempt.

## Dead Letter Policy

Retryable failures that exhaust attempts become `dead_lettered`. The notification `status_reason` records `retry budget exhausted: <last provider error>` so the dashboard Operations page explains both the terminal policy and the last provider failure.

## Webhook Delivery Retries

Webhook deliveries retry non-2xx responses and network errors. Manual replay is available only for `failed` or `retry_scheduled` deliveries whose endpoint is still active. Disabled endpoint test sends and replays are rejected, and queued deliveries claimed after endpoint disablement are marked `failed` without an outbound request.

## Manual Replay

Run:

```bash
WORKSPACE_ID=ws_... pnpm replay:dlq msg_...
```

The script moves the message back to `queued`, creates delivery outbox work, and writes an audit log.
