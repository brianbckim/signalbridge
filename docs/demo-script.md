# Demo Walkthrough Script

Use the local Docker Compose stack for this short technical walkthrough.

## 1. Start The Stack

```bash
pnpm install
pnpm env:init
docker compose up --build -d
pnpm db:migrate
pnpm db:seed
pnpm portfolio:assets
```

SignalBridge runs as a local production-style platform: API, dashboard, Postgres, Redis/BullMQ workers, provider simulator, webhook receiver demo, Prometheus, and Grafana.

## 2. Log Into The Dashboard

Open http://localhost:5173.

- Email: `demo@signalbridge.dev`
- Password: `password123`

The dashboard uses workspace membership and RBAC. API keys are scoped separately from dashboard user sessions.

## 3. Show Overview

Open the Overview page.

The Overview page is the operational entry point: total messages, delivered/failed/suppressed/retry/dead-letter counts, webhook issues, and recent activity. The generated demo data intentionally includes failure states so operations behavior is visible during a short walkthrough.

## 4. Show Templates And API Keys

Open Templates and API Keys.

Developers manage reusable templates and create scoped API keys. Raw keys are shown once; stored keys are hashed and later displayed only by prefix.

## 5. Send A Message Via cURL

Use the local demo output for the API key, or replace the key manually:

```bash
API_KEY="$(jq -r .api_key .signalbridge-portfolio.json)"
TEMPLATE_ID="$(jq -r .templates.order.id .signalbridge-portfolio.json)"

curl -X POST http://localhost:3000/v1/messages \
  -H "Authorization: Bearer $API_KEY" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: local-demo-ORD-1001" \
  -d "{
    \"channel\": \"email\",
    \"to\": \"success@example.com\",
    \"template_id\": \"$TEMPLATE_ID\",
    \"template_data\": { \"name\": \"Demo User\", \"order_id\": \"ORD-1001\" },
    \"metadata\": { \"order_id\": \"ORD-1001\", \"source\": \"local-demo\" }
  }"
```

The API server does not send directly. It records the message, appends lifecycle events, and writes an outbox row in the same transaction.

## 6. Open Message Detail

Open the created message from the Messages page.

- Idempotency prevents duplicate sends on client retries.
- The event log is append-only; current notification status is a projection.
- Delivery attempts record provider latency and failure details.
- Provider callbacks move messages through accepted, delivered, bounced, or late-event states.
- Provider callbacks are signed by the simulator and verified by the API before they can mutate message state.

## 7. Show Webhook Delivery

Open the Webhooks page.

- Webhook delivery is signed over the exact raw JSON body.
- Timestamps protect against replay.
- Failed and retry-scheduled deliveries can be manually replayed from the dashboard while their endpoint is active.
- Succeeded, pending, sending, or disabled-endpoint deliveries are intentionally not replayable, which prevents duplicate customer side effects.

To force a failure:

```bash
curl -X POST http://localhost:4100/mode/fail
```

Send another message, then return the receiver to success:

```bash
curl -X POST http://localhost:4100/mode/success
```

Click Replay on the failed delivery.

## 8. Show Operations

Open Operations.

- Workers handle provider latency and failure outside the request path.
- Reaper handles stuck or due retry states.
- Dead-letter rows give operators a recovery surface and include a `retry budget exhausted: ...` reason when retryable provider failures exhaust attempts.
- Health/readiness, worker heartbeats, logs, metrics, and runbooks support local operations.

## 9. Show Verification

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

This is production-style local infrastructure, not a live production SaaS. It uses a provider simulator and local Docker Compose verification to demonstrate the architecture and reliability model.
