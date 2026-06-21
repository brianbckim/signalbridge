# ADR 004: Event Log And Projection

## Decision

Store append-only notification events and keep the current notification status as a projection.

## Rationale

The event log explains how a message reached its state. The projection keeps list/detail queries fast.

## Consequences

Every state change must write both event and projection inside one transaction.

Notification event appends are centralized in `@signalbridge/domain-events` so the API, delivery worker, and reaper use the same sequence locking, webhook delivery creation, outbox enqueueing, and audit behavior.
