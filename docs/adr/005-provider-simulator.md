# ADR 005: Provider Simulator

## Decision

Build a real provider simulator service instead of stubbing provider success inside the worker.

## Rationale

Retries, callbacks, duplicate callbacks, out-of-order callbacks, and timeouts need an external boundary to test realistic behavior.

## Consequences

Local Docker Compose includes the simulator and uses recipient addresses to select scenarios.

Delivery workers pass a stable provider idempotency key based on the notification ID. This lets simulator scenarios such as `flaky@example.com` model provider-side retry recovery instead of resetting behavior on each attempt.
