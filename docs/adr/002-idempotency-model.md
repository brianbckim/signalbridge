# ADR 002: Idempotency Model

## Decision

Scope idempotency by workspace, method, path, and `Idempotency-Key`. Store a canonical request hash and completed response body.

## Rationale

Clients can retry safely without creating duplicate notifications.

## Consequences

In-progress requests return conflict rather than blocking indefinitely.
