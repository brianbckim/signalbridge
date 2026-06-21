# Local Development

## Prerequisites

- Node.js 20+
- pnpm 9+
- Docker Desktop or Docker Engine with Compose
- k6 for load tests

## Setup

```bash
pnpm install
pnpm env:init
docker compose up -d postgres redis
pnpm db:migrate
pnpm db:seed
docker compose up --build
```

`.env.example` is a template only. `pnpm env:init` writes a local ignored `.env` with generated secrets for dashboard sessions, API key hashing, encryption, provider callbacks, and provider simulator admin access.

Local webhook URL creation is locked down by default. Set `ALLOW_LOCAL_WEBHOOKS=true` only when you need to create custom loopback or private-network webhook endpoints during development; cloud metadata, unspecified, multicast, and link-local addresses are still rejected.

## Daily Development

```bash
pnpm dev
```

This runs workspace development scripts. For the full distributed stack, prefer Docker Compose so Redis, PostgreSQL, workers, simulator, receiver, Prometheus, and Grafana run together.

If host ports are already occupied, use the Compose published-port environment variables documented in `README.md` and pass matching `DATABASE_URL` and `REDIS_URL` values to host-side commands such as `pnpm db:migrate`, `pnpm db:seed`, and load tests. Keep `WEBHOOK_RECEIVER_URL` as the Docker-internal receiver URL while seeding a Compose stack so worker containers can dispatch webhooks to the receiver service.

Run local load tests after `pnpm db:seed` has written `prisma/seed-output.json`:

```bash
pnpm load:test
pnpm load:webhooks
```

Use `SIGNALBRIDGE_BASE_URL` or `WEBHOOK_RECEIVER_URL` when the API or webhook receiver is published on non-default host ports. The load-test commands read local seed credentials automatically and generate a unique run ID for each execution.

## Seed Data

`pnpm db:seed` creates:

- `demo@signalbridge.dev` / `password123`
- Demo workspace
- Development API key in `prisma/seed-output.json`
- Order confirmation and password reset templates
- Local webhook endpoint
- Sample suppression

`pnpm portfolio:prepare` builds the richer demo dataset used by screenshots and Playwright capture. It creates delivered, failed, suppressed, retry-scheduled, replayed-webhook, and dead-lettered examples, then writes local ignored metadata to `.signalbridge-portfolio.json`.

Regenerate the versioned demo screenshots and walkthrough video with:

```bash
pnpm portfolio:assets
```

## Useful Scenario Recipients

- `success@example.com`
- `bounce@example.com`
- `invalid@example.com`
- `timeout@example.com`
- `flaky@example.com`
- `slow@example.com`
- `duplicate@example.com`
- `outoforder@example.com`
- `never@example.com`

`flaky@example.com` fails the first two provider attempts and succeeds on the third attempt. Delivery retries use the notification ID as the stable provider idempotency key, so this scenario exercises real retry recovery instead of creating a new provider-side operation per attempt.

## Reset Local Data

```bash
docker compose down -v
pnpm env:init
docker compose up -d postgres redis
pnpm db:migrate
pnpm db:seed
```
