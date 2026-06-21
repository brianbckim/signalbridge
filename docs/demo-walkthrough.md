# Demo Walkthrough

## What SignalBridge Is

SignalBridge is a production-style local developer notification platform. It exposes REST APIs for creating transactional email-style messages, runs asynchronous delivery and webhook workers, tracks message lifecycle state through append-only events, and provides a React dashboard for operations and debugging.

It is intentionally local and simulator-backed: Docker Compose starts the API, dashboard, PostgreSQL, Redis/BullMQ workers, provider simulator, webhook receiver demo, Prometheus, and Grafana.

## Why This Project Exists

The project demonstrates the platform engineering behind a developer-facing notification system: idempotent APIs, transactional outbox, queue workers, retries, signed webhooks, operational visibility, and end-to-end verification. The system is organized as a cohesive local platform rather than a CRUD-only service.

## System Architecture

The high-level architecture is documented in [`docs/assets/diagrams/architecture.mmd`](assets/diagrams/architecture.mmd).

Core components:

- Fastify API for REST endpoints, authentication, idempotency, rate limiting, dashboard session handling, and provider callbacks.
- PostgreSQL for workspaces, templates, notifications, notification events, delivery attempts, outbox rows, webhook endpoints, and audit logs.
- Redis/BullMQ for asynchronous delivery and webhook queues.
- Worker services for outbox publishing, provider delivery, webhook dispatch, and retry reaping.
- Provider simulator for deterministic success, invalid recipient, bounce, timeout, flaky, duplicate callback, and out-of-order callback scenarios.
- Webhook receiver demo for local signed webhook verification and failure/replay demonstrations.
- React dashboard for overview metrics, message timelines, templates, API keys, webhook deliveries, suppressions, and operations.

## Main User Flow

1. A developer logs into the dashboard and creates a template.
2. The developer creates a scoped API key. The raw key is shown once; later views only show the prefix.
3. A client sends `POST /v1/messages` with an `Idempotency-Key`.
4. The API authenticates the key, checks scopes and rate limits, renders the template, records the notification, appends initial events, and writes an outbox row in one transaction.
5. The outbox publisher reads pending outbox rows and enqueues BullMQ jobs.
6. The delivery worker sends through the provider simulator and records delivery attempts.
7. The provider simulator calls back with accepted, delivered, bounced, duplicate, or out-of-order events.
8. The API deduplicates provider events and updates the notification projection only when the transition is valid.
9. Notification events create webhook delivery rows, which are published through the webhook worker.
10. The webhook worker signs the raw JSON body with timestamped HMAC headers and dispatches it to the receiver.
11. The dashboard shows the message detail timeline, delivery attempts, provider message id, webhook deliveries, and metadata.

## Reliability Mechanisms

- Idempotency stores request hashes and replays the completed response for duplicate same-body requests.
- Same `Idempotency-Key` with a different body returns `409`.
- Concurrent same-key requests create only one message.
- Transactional outbox prevents accepting a message without recording the queue intent.
- Notification status is a projection from event-backed workflow state.
- A shared domain-events package keeps notification event sequencing, webhook delivery creation, outbox work, and audit logs consistent across the API and workers.
- Retry policies schedule transient delivery and webhook failures.
- Provider retries use a stable provider idempotency key based on the notification ID.
- Dead-letter state records retry exhaustion with a `retry budget exhausted: ...` status reason.
- Reaper processes due retries and recovers stuck `sending` records.
- Provider callback deduplication prevents duplicate provider events from double-mutating state.
- Out-of-order callback handling records late events without regressing terminal status.
- Webhook replay is limited to failed or retry-scheduled deliveries on active endpoints; disabled endpoints fail queued deliveries without sending outbound requests.

## Operations Mechanisms

- `/healthz` and `/readyz` endpoints distinguish process health from dependency readiness.
- Active worker heartbeats are persisted and displayed in the operations dashboard, grouped to avoid stale-instance clutter.
- Outbox and queue state are visible through operations APIs.
- Prometheus metrics are exposed by local services and scraped by the Compose stack.
- Structured Pino logs redact common secrets and PII fields.
- Runbooks document local failure recovery and operational checks.

## Security Mechanisms

- API keys are hashed with an HMAC secret and looked up by prefix.
- API keys carry explicit scopes such as `messages:write`, `messages:read`, and `webhooks:read`.
- Dashboard users are authorized through workspace roles.
- Webhook payloads are signed with timestamped HMAC headers over the exact raw body.
- Recipient addresses are encrypted at rest, hashed for lookup, and masked in dashboard/API responses.
- Logging redaction masks common secret and recipient fields.
- Webhook endpoint creation rejects private/local IP destinations unless the local development flag is enabled.

## Testing and Verification

Verification covers:

- Unit tests for crypto, retry policy, state transitions, SDK behavior, rate limiting, webhook signing, and redaction.
- Integration tests for message creation, idempotency, concurrent requests, suppression, authorization, provider callbacks, webhooks, replay, reaper behavior, and worker flows.
- Playwright tests for dashboard login, message timeline viewing, a full dashboard flow involving templates, API keys, messages, webhook failure and replay, and the screenshot/video capture flow.
- Smoke test that sends a real local message to `success@example.com`, waits for `delivered`, verifies events, verifies a signed webhook, and fetches message detail.
- Capture script that logs into the real dashboard and generates screenshots/video from the running Docker Compose stack.

## Scope Boundaries

- Demo data is local and simulator-backed.
- Provider delivery uses the local simulator instead of a live email provider.
- The repository does not include a live production SaaS deployment or production on-call process.
- Load tests are local sanity profiles, not a hyperscale benchmark.
- Basic OpenTelemetry instrumentation exists, but full distributed tracing requires a collector/exporter setup.
