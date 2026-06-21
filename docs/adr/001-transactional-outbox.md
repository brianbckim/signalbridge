# ADR 001: Transactional Outbox

## Decision

Write outbox rows in the same transaction as domain state changes, then publish them asynchronously to BullMQ.

## Rationale

This prevents losing queue work when the API commits database changes but crashes before publishing.

## Consequences

The outbox publisher must be monitored. Duplicate publish attempts are possible, so workers must be idempotent.
