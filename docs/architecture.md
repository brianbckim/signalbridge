# Architecture

## Problem

Developers need a trustworthy transactional notification service that records intent durably, survives process crashes, retries external delivery, exposes delivery state, and notifies customer systems with signed webhooks.

## Goals

- Durable message acceptance and lifecycle state.
- At-least-once delivery with idempotent consumers.
- Signed, retrying customer webhooks.
- Workspace isolation and developer-friendly API keys.
- Operational visibility through logs, metrics, heartbeats, and dashboard pages.

## Non-goals

- Multi-channel delivery beyond email in this version.
- Real external email provider integration.
- One-command live production SaaS deployment.

## System Overview

```mermaid
sequenceDiagram
  participant Client
  participant API
  participant DB as PostgreSQL
  participant Outbox
  participant Delivery
  participant Provider
  participant Webhook
  Client->>API: POST /v1/messages
  API->>DB: notification + events + outbox in transaction
  Outbox->>DB: poll pending rows with SKIP LOCKED
  Outbox->>Delivery: BullMQ message-delivery job
  Delivery->>Provider: send email
  Provider->>API: callbacks
  API->>DB: provider event + notification event + webhook outbox
  Outbox->>Webhook: BullMQ webhook-delivery job
  Webhook->>Client: signed event POST
```

## Core Services

- API: authentication, dashboard endpoints, developer API, idempotency, rate limits, templates, messages, callbacks, webhooks, operations.
- worker-outbox: publishes pending outbox rows to BullMQ with database locking.
- worker-delivery: consumes message jobs, calls the provider simulator, writes attempts/events, schedules retries.
- worker-webhooks: signs and sends customer webhooks, records attempts, schedules retries.
- worker-reaper: reconciles stuck or due records and recreates outbox work.
- provider-simulator: deterministic external provider simulation.
- webhook-receiver-demo: local receiver with signature verification and failure mode switch.
- @signalbridge/domain-events: shared event helper used by the API and workers to append notification events, create matching webhook deliveries, enqueue outbox rows, and write webhook delivery audit records consistently.

## Data Model

PostgreSQL owns users, workspaces, members, API keys, templates, notifications, notification events, delivery attempts, idempotency keys, outbox events, webhook endpoints, webhook deliveries, suppressions, audit logs, provider events, and worker heartbeats.

## Message Lifecycle

Messages move through `accepted`, `queued`, `sending`, `sent`, `delivered`, `retry_scheduled`, `failed`, `suppressed`, `dead_lettered`, or `canceled`. Every transition appends a `notification_events` row; the `notifications.status` column is a projection.

## Outbox Pattern

API and workers create outbox rows in the same transaction as domain changes. The outbox publisher uses `FOR UPDATE SKIP LOCKED`, BullMQ job IDs equal to outbox IDs, and status updates after publication.

## Queue And Worker Design

`message-delivery` jobs deliver notifications. Provider retries reuse the notification ID as the provider idempotency key so retried attempts target the same provider-side operation. `webhook-delivery` jobs dispatch customer webhooks. Consumers are written to tolerate duplicates by checking terminal statuses and current delivery state.

## Webhook Design

Webhook payloads include event ID, type, timestamp, and data. Headers include `SignalBridge-Event-Id`, `SignalBridge-Timestamp`, and `SignalBridge-Signature`. The signature is HMAC-SHA256 over `timestamp.raw_body`. Manual replay is limited to failed or retry-scheduled deliveries on active endpoints; disabled endpoints are not dispatched and are terminally failed when claimed.

## Observability Design

Services emit Pino structured logs, Prometheus metrics, basic OpenTelemetry spans, health endpoints, and worker heartbeats. The dashboard reads operations endpoints backed by these records.

## Security Design

Secrets are hashed or encrypted, recipients are encrypted and masked, API keys are never stored raw, dashboard passwords are hashed, logs redact sensitive fields, webhook URLs are restricted, and audit logs capture sensitive operations.

## Tradeoffs

The local stack uses Redis/BullMQ for queues because it is easy to run with Docker Compose. The outbox boundary keeps the queue migration path open for SQS or Kafka without changing API write semantics.
