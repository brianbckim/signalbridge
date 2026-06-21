# ADR 003: At-Least-Once Delivery

## Decision

SignalBridge provides at-least-once internal queue processing and signed webhook delivery.

## Rationale

Exactly-once delivery across external providers and customer endpoints is not realistic. Durable event logs and idempotency are the practical boundary.

## Consequences

Customers should deduplicate webhook events by `SignalBridge-Event-Id`.

Manual webhook replay is intentionally constrained to failed or retry-scheduled deliveries on active endpoints. The platform rejects replay for pending, sending, succeeded, or disabled-endpoint deliveries to avoid duplicate customer side effects.
