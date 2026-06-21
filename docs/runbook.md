# Runbook

## Queue Backlog Growing

Check `/v1/operations/queues`, Redis health, and worker heartbeats. Scale delivery/webhook workers. Inspect provider latency and webhook endpoint errors.

## Provider Failure Spike

Check provider metrics and delivery attempt errors. In environments using the included provider simulator, inspect provider simulator `/admin/scenarios`. Messages with retryable failures should move to `retry_scheduled`. If attempts exhaust, review dead letters.

## Webhook Failure Spike

Use the Webhooks page to inspect delivery attempts and response excerpts. In local or demo receiver-backed runs, switch the demo receiver to success mode with `POST /mode/success`. Replay failed or retry-scheduled deliveries from the dashboard while the endpoint is active. Succeeded, pending, sending, and disabled-endpoint deliveries are not replayable.

If an endpoint was disabled while deliveries were queued, the webhook worker marks each claimed delivery `failed` with `Webhook endpoint is disabled.` and does not send an outbound request. Re-enable or recreate the endpoint before sending new test events or replaying retryable deliveries.

## Outbox Stuck

Check worker-outbox heartbeat. Restart the worker. Pending rows are durable and will be republished.

## Worker Down

Operations page shows stale heartbeats. Restart the affected service and watch queue metrics.

## DB Unavailable

API readiness fails. Restore database connectivity, verify migrations, then restart API/workers.

## Redis Unavailable

Message creation fails closed for rate limiting and queues stop processing. Restore Redis, then restart workers if BullMQ connections do not recover.

## DLQ Replay

Use the Operations page to find dead-lettered messages. Retry-exhausted provider failures include a `retry budget exhausted: ...` reason. To replay a dead-lettered message, run:

```bash
WORKSPACE_ID=ws_... pnpm replay:dlq msg_...
```
