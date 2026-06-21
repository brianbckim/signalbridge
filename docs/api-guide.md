# API Guide

## Authentication

Developer APIs use `Authorization: Bearer sb_test_...`. Dashboard APIs use the `sb_session` HttpOnly cookie created by `/auth/login`.

## API Keys

Create keys from the dashboard or `POST /v1/api-keys`. Raw keys are returned only once. Stored fields include prefix, HMAC hash, scopes, status, last used time, and revocation metadata.

Scopes:

- `messages:write`
- `messages:read`
- `templates:write`
- `templates:read`
- `webhooks:write`
- `webhooks:read`
- `suppressions:write`
- `suppressions:read`
- `operations:read`

## Messages

`POST /v1/messages` requires an API key with `messages:write` and an `Idempotency-Key`.

```json
{
  "channel": "email",
  "to": "success@example.com",
  "template_id": "tmpl_...",
  "template_data": { "name": "Demo User" },
  "metadata": { "order_id": "ORD-123" }
}
```

The response is `202 Accepted` with the message ID, masked recipient, status, and template ID.

Read endpoints:

- `GET /v1/messages`
- `GET /v1/messages/:message_id`
- `GET /v1/messages/:message_id/events`
- `GET /v1/messages/:message_id/events/stream`
- `POST /v1/messages/:message_id/cancel`

## Templates

Templates are rendered with Handlebars and snapshotted into each notification at send time.

- `POST /v1/templates`
- `GET /v1/templates`
- `GET /v1/templates/:template_id`
- `PATCH /v1/templates/:template_id`
- `POST /v1/templates/:template_id/preview`
- `DELETE /v1/templates/:template_id`

## Webhooks

`DELETE /v1/webhook-endpoints/:id` soft-disables an endpoint. Disabled endpoints cannot send test events or replay deliveries.

- `POST /v1/webhook-endpoints`
- `GET /v1/webhook-endpoints`
- `PATCH /v1/webhook-endpoints/:id`
- `DELETE /v1/webhook-endpoints/:id`
- `POST /v1/webhook-endpoints/:id/test` (active endpoints only)
- `GET /v1/webhook-deliveries`
- `GET /v1/webhook-deliveries/:id`
- `POST /v1/webhook-deliveries/:id/replay` (failed or retry-scheduled deliveries on active endpoints only)

Webhook delivery list responses and message detail webhook delivery rows include `endpoint_status` so dashboards and clients can disable replay actions for disabled endpoints. Replay requests for `pending`, `sending`, or `succeeded` deliveries return `409` instead of enqueueing duplicate webhook work.

## Suppressions

- `POST /v1/suppressions`
- `GET /v1/suppressions`
- `DELETE /v1/suppressions/:id`

## Error Format

```json
{
  "error": {
    "code": "rate_limit_exceeded",
    "message": "Message send rate limit exceeded.",
    "request_id": "req_...",
    "docs_url": "/docs/errors/rate_limit_exceeded",
    "details": {}
  }
}
```

## Pagination

List endpoints use `limit` and cursor-style `next_cursor` where implemented.
