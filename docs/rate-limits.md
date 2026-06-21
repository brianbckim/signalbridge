# Rate Limits

## Defaults

- 100 message creation requests per minute per API key.
- 1000 message creation requests per hour per workspace.

## Headers

Responses include:

- `X-RateLimit-Limit`
- `X-RateLimit-Remaining`
- `X-RateLimit-Reset`
- `Retry-After` when exceeded.

## Redis Failure Policy

Message send APIs fail closed with `503 rate_limiter_unavailable` when Redis is unavailable. Dashboard read APIs are not rate limited in the local implementation.

## Quotas

Workspace quotas can be layered on the same Redis counters or moved to database-backed plan limits.
