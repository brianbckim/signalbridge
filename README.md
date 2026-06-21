# SignalBridge

A production-style developer notification platform with REST APIs, idempotent message creation, queue-backed delivery workers, signed webhooks, retries, observability, and a React operations dashboard.

Stack: TypeScript, Fastify, React, Vite, PostgreSQL, Prisma, Redis, BullMQ, Docker Compose, Playwright, Vitest, Prometheus, Grafana, Pino, OpenTelemetry SDK.

## Screenshots

Generated from the real local dashboard with `pnpm portfolio:assets`.

The demo seed intentionally includes delivered, failed, suppressed, retry, and dead-letter states to show operational behavior.

![Overview dashboard](docs/assets/screenshots/01-overview-dashboard.png)
_Overview dashboard with lifecycle counts, webhook issue indicators, and recent activity._

![Message detail timeline](docs/assets/screenshots/03-message-detail-timeline.png)
_Message detail timeline showing event-backed delivery state, provider attempt data, readable JSON payloads, metadata, and webhook delivery history._

![Webhook failure and replay](docs/assets/screenshots/04-webhook-failure-and-replay.png)
_Webhook endpoint and delivery history with retry/replay evidence._

![Operations dashboard](docs/assets/screenshots/05-operations-dashboard.png)
_Operations dashboard with health, queue/outbox activity, active workers, and dead-letter examples._

![Messages list](docs/assets/screenshots/02-messages-list.png)
_Messages list with delivered, failed, suppressed, retry, and dead-letter states._

![API keys](docs/assets/screenshots/06-api-keys.png)
_API key management showing prefixes only, not raw keys._

![Templates](docs/assets/screenshots/07-templates.png)
_Template list and preview with deterministic demo-safe content._

More generated assets are documented in [docs/screenshots.md](docs/screenshots.md).

## What This Project Demonstrates

- **REST API design:** Versioned Fastify APIs for messages, templates, API keys, webhooks, suppressions, usage, and operations.
- **Developer-facing platform UX:** Dashboard flows for templates, API keys, message detail timelines, webhook replay, suppressions, and operations.
- **Idempotency and duplicate prevention:** Request hashing, duplicate same-body replay, changed-body `409`, and concurrent same-key protection.
- **Transactional outbox:** Message acceptance and queue intent are committed together before asynchronous processing.
- **Async workers and queues:** BullMQ workers publish outbox rows, send provider requests, dispatch webhooks, and run retry reaping.
- **Message lifecycle state machine:** Append-only events drive status projection across queued, sending, sent, delivered, failed, suppressed, retry, and dead-letter states.
- **Shared domain event boundary:** API and workers use one domain-events package for notification event sequencing, webhook delivery creation, outbox enqueueing, and audit consistency.
- **Retry/backoff and dead-letter handling:** Provider and webhook retries, stable provider idempotency across attempts, retry exhaustion reasons, and stuck-record recovery.
- **Signed webhooks and replay:** Timestamped HMAC signatures over exact raw bodies, retry scheduling, active-endpoint-only test sends, and replay limited to failed or retry-scheduled deliveries.
- **Rate limiting and API-key auth:** Hashed API keys, prefixes, scopes, workspace limits, and dashboard RBAC.
- **Observability and operations:** Structured redacted logs, Prometheus metrics, readiness checks, worker heartbeats, operations dashboard, and runbooks.
- **Testing and Docker verification:** Unit, integration, worker, smoke, Playwright E2E, and demo asset generation against Docker Compose.

## Architecture

```mermaid
flowchart LR
  Client["Developer Client / SDK"] -->|"POST /v1/messages + Idempotency-Key"| API["Fastify API"]
  Dashboard["React Operations Dashboard"] -->|"cookie session / RBAC"| API
  API -->|"transactional write"| Postgres[("PostgreSQL")]
  API -->|"rate limits"| Redis[("Redis")]
  Postgres --> Events["Notification Events"]
  Postgres --> Outbox["Transactional Outbox"]
  Outbox --> Publisher["Outbox Publisher"]
  Publisher --> Queues["Redis / BullMQ Queues"]
  Queues --> Delivery["Delivery Worker"]
  Delivery --> Provider["Provider Simulator"]
  Provider -->|"provider callback"| API
  Queues --> Webhooks["Webhook Worker"]
  Webhooks -->|"signed HMAC POST"| Receiver["Webhook Receiver Demo"]
  Reaper["Reaper Worker"] -->|"due retries / stuck records"| Postgres
  API -->|"exposes /metrics"| Prometheus["Prometheus"]
  Provider -->|"exposes /metrics"| Prometheus
  Prometheus --> Grafana["Grafana"]
```

Diagram sources:

- [Architecture](docs/assets/diagrams/architecture.mmd)
- [Message lifecycle](docs/assets/diagrams/message-lifecycle.mmd)
- [Webhook delivery](docs/assets/diagrams/webhook-delivery.mmd)

## Message Lifecycle

```mermaid
stateDiagram-v2
  [*] --> accepted
  accepted --> queued
  accepted --> suppressed
  queued --> sending
  queued --> canceled
  sending --> sent
  sending --> delivered
  sent --> delivered
  sending --> retry_scheduled
  retry_scheduled --> queued
  retry_scheduled --> dead_lettered
  sending --> failed
  sending --> dead_lettered
  sent --> failed: bounce
  delivered --> [*]
  failed --> [*]
  suppressed --> [*]
  dead_lettered --> [*]
  canceled --> [*]
```

## Quickstart

```bash
pnpm install
pnpm env:init
docker compose up --build -d
pnpm db:migrate
pnpm db:seed
pnpm smoke
```

`pnpm env:init` creates a local ignored `.env` with per-machine secrets. Local webhook endpoint creation is locked down by default; set `ALLOW_LOCAL_WEBHOOKS=true` only when you need custom loopback or private-network test receivers. To avoid host port conflicts, override published ports when starting Compose, for example `POSTGRES_PUBLISHED_PORT=15432 REDIS_PUBLISHED_PORT=16379 API_PUBLISHED_PORT=13000 DASHBOARD_PUBLISHED_PORT=15173 API_PUBLIC_BASE_URL=http://localhost:13000 DASHBOARD_PUBLIC_URL=http://localhost:15173 docker compose up --build -d`. When PostgreSQL or Redis ports are overridden, pass matching `DATABASE_URL` and `REDIS_URL` values to host-side commands such as `pnpm db:migrate`, `pnpm db:seed`, and load tests; keep `WEBHOOK_RECEIVER_URL` as the Docker-internal receiver URL while seeding the Compose stack.

Local services:

- Dashboard: http://localhost:5173
- API: http://localhost:3000
- API docs: http://localhost:3000/docs
- Provider simulator: http://localhost:4000
- Webhook receiver demo: http://localhost:4100
- Prometheus: http://localhost:9090
- Grafana: http://localhost:3001

## Demo Credentials

- Dashboard email: `demo@signalbridge.dev`
- Dashboard password: `password123`

`pnpm db:seed` writes a local ignored `prisma/seed-output.json` with a demo API key. `pnpm portfolio:prepare` writes a local ignored `.signalbridge-portfolio.json` with deterministic screenshot/demo IDs and a local demo API key.

## Example API Request

```bash
curl -X POST http://localhost:3000/v1/messages \
  -H "Authorization: Bearer sb_test_REPLACE_ME" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: order-ORD-1001-confirmation" \
  -d "{
    \"channel\": \"email\",
    \"to\": \"success@example.com\",
    \"template_id\": \"tmpl_REPLACE_ME\",
    \"template_data\": { \"name\": \"Demo User\", \"order_id\": \"ORD-1001\" },
    \"metadata\": { \"order_id\": \"ORD-1001\" }
  }"
```

## SDK Example

```ts
import { SignalBridgeClient } from "@signalbridge/sdk-js";

const client = new SignalBridgeClient({
  apiKey: process.env.SIGNALBRIDGE_API_KEY!,
  baseUrl: "http://localhost:3000",
});

await client.messages.create({
  channel: "email",
  to: "success@example.com",
  templateId: process.env.SIGNALBRIDGE_TEMPLATE_ID!,
  templateData: { name: "Demo User", order_id: "ORD-1001" },
  metadata: { order_id: "ORD-1001" },
  idempotencyKey: "order-ORD-1001-confirmation",
});
```

## Demo Assets

Regenerate screenshots and the walkthrough video from the running local app:

```bash
pnpm portfolio:assets
```

Individual commands:

```bash
pnpm portfolio:prepare
pnpm portfolio:capture
pnpm portfolio:verify
```

Generated assets:

- `docs/assets/screenshots/01-overview-dashboard.png`
- `docs/assets/screenshots/02-messages-list.png`
- `docs/assets/screenshots/03-message-detail-timeline.png`
- `docs/assets/screenshots/04-webhook-failure-and-replay.png`
- `docs/assets/screenshots/05-operations-dashboard.png`
- `docs/assets/screenshots/06-api-keys.png`
- `docs/assets/screenshots/07-templates.png`
- `docs/assets/demo/signalbridge-walkthrough.webm`
- `docs/assets/demo/signalbridge-walkthrough.gif` when `ffmpeg` is available

## Verification Commands

```bash
pnpm smoke
pnpm test:unit
pnpm test:integration
pnpm test:e2e
pnpm typecheck
pnpm lint
pnpm build
pnpm load:test
pnpm load:webhooks
pnpm portfolio:assets
```

See [Verification](docs/verification.md) for the verification commands and coverage notes.

## Documentation

- [Local development](docs/local-development.md)
- [Verification](docs/verification.md)
- [Demo walkthrough](docs/demo-walkthrough.md)
- [Demo script](docs/demo-script.md)
- [Screenshot catalog](docs/screenshots.md)
- [Load test results](docs/load-test-results.md)
- [Architecture](docs/architecture.md)
- [API guide](docs/api-guide.md)
- [Webhook guide](docs/webhook-guide.md)
- [Idempotency](docs/idempotency.md)
- [Rate limits](docs/rate-limits.md)
- [Retries and DLQ](docs/retries-and-dlq.md)
- [Security](docs/security.md)
- [Observability](docs/observability.md)
- [Failure modes](docs/failure-modes.md)
- [Runbook](docs/runbook.md)
- [Scaling](docs/scaling.md)
- [Deployment considerations](docs/deployment.md)
- [Terraform baseline](infra/terraform/README.md)

Architecture decision records:

- [Transactional outbox](docs/adr/001-transactional-outbox.md)
- [Idempotency model](docs/adr/002-idempotency-model.md)
- [At-least-once delivery](docs/adr/003-at-least-once-delivery.md)
- [Event log and projection](docs/adr/004-event-log-and-projection.md)
- [Provider simulator](docs/adr/005-provider-simulator.md)

## Limitations

- Provider delivery uses the deterministic provider simulator included in this repository, not a real email provider.
- Docker Compose verifies a local platform deployment; this repository does not include a live production SaaS deployment.
- Deployment docs are cloud deployment considerations unless applied in a target environment.
- Basic OpenTelemetry SDK instrumentation exists, but full distributed tracing requires a collector/exporter setup.
- Local webhook demos may depend on `host.docker.internal` or the Compose network depending on OS and container runtime.
- Demo data is deterministic and safe for screenshots; it is not production traffic.
