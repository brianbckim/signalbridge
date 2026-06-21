# Load Test Results

## How To Run

Start the Docker Compose stack and seed it first. If default host ports are
available, the normal quickstart is enough:

```bash
docker compose up --build -d
pnpm db:migrate
pnpm db:seed
```

If host ports are already in use, override the published ports when starting
Compose and use matching host URLs for host-side commands:

```bash
POSTGRES_PUBLISHED_PORT=15432 \
REDIS_PUBLISHED_PORT=16379 \
API_PUBLISHED_PORT=13000 \
DASHBOARD_PUBLISHED_PORT=15173 \
API_PUBLIC_BASE_URL=http://localhost:13000 \
DASHBOARD_PUBLIC_URL=http://localhost:15173 \
PROVIDER_PUBLISHED_PORT=14000 \
WEBHOOK_RECEIVER_PUBLISHED_PORT=14100 \
PROMETHEUS_PUBLISHED_PORT=19090 \
GRAFANA_PUBLISHED_PORT=13001 \
docker compose up --build -d

DATABASE_URL="postgresql://signalbridge:signalbridge@127.0.0.1:15432/signalbridge?schema=public" \
REDIS_URL="redis://127.0.0.1:16379" \
pnpm db:migrate

DATABASE_URL="postgresql://signalbridge:signalbridge@127.0.0.1:15432/signalbridge?schema=public" \
REDIS_URL="redis://127.0.0.1:16379" \
pnpm db:seed
```

Keep `.env`'s `WEBHOOK_RECEIVER_URL` as the Docker-internal receiver URL when
seeding the Compose stack. For the default local stack this is
`http://webhook-receiver-demo:4100/webhooks/signalbridge`; changing it to a
host-published `localhost` URL during seed makes Docker workers call their own
container instead of the receiver.

Message baseline:

```bash
# Set SIGNALBRIDGE_BASE_URL only when the API published port is not the default 3000.
SIGNALBRIDGE_BASE_URL="http://localhost:13000" pnpm load:test
```

Webhook stress:

```bash
# Set WEBHOOK_RECEIVER_URL only when the receiver published port is not the default 4100.
WEBHOOK_RECEIVER_URL="http://localhost:14100/webhooks/signalbridge" pnpm load:webhooks
```

`send-messages.js` is a baseline test that stays below the default local
`MESSAGE_RATE_LIMIT_PER_MINUTE=100` quota. Increase
`SIGNALBRIDGE_LOAD_VUS`, reduce `SIGNALBRIDGE_LOAD_SLEEP_SECONDS`, or raise the
local rate limit only when intentionally measuring throttling or higher-volume
capacity. `webhook-stress.js` sends signed local webhook payloads; missing
secrets or signature failures are treated as test failures. The root load-test
commands read `prisma/seed-output.json` and generate a unique run ID for each
execution so repeated runs create new messages and webhook event IDs instead of
reusing prior idempotency keys.

## Representative Local Results

The values below are representative Docker Compose sanity results for the
profiles above. Treat them as a local baseline, not a service-level objective.
Before collecting results, confirm API readiness through `/readyz`.

### Message Baseline

Command:

```bash
SIGNALBRIDGE_BASE_URL="http://localhost:13000" \
pnpm load:test -- --summary-export /tmp/signalbridge-send-messages-summary.json
```

Result:

| Metric | Value |
| --- | ---: |
| VUs | 2 |
| Duration | 1m |
| Requests | 60 |
| Throughput | 0.981 requests/sec |
| Accepted checks | 60 / 60 |
| HTTP failure rate | 0.00% |
| Average latency | 37.47 ms |
| p90 latency | 55.18 ms |
| p95 latency | 62.54 ms |
| Max latency | 70.21 ms |

Backend state after worker processing:

| Check | Value |
| --- | ---: |
| Notifications delivered | 60 |
| Provider delivery attempts | 60 |
| Message outbox rows published | 60 |
| Webhook outbox rows published | 120 |
| Webhook deliveries succeeded | 120 |
| Webhook deliveries failed or retry scheduled | 0 |

### Signed Webhook Receiver Stress

Command:

```bash
WEBHOOK_RECEIVER_URL="http://localhost:14100/webhooks/signalbridge" \
pnpm load:webhooks -- --summary-export /tmp/signalbridge-webhook-stress-summary.json
```

Result:

| Metric | Value |
| --- | ---: |
| VUs | 5 |
| Duration | 1m |
| Requests | 300 |
| Throughput | 4.954 requests/sec |
| Accepted checks | 300 / 300 |
| HTTP failure rate | 0.00% |
| Average latency | 8.13 ms |
| p90 latency | 15.51 ms |
| p95 latency | 18.37 ms |
| Max latency | 27.71 ms |
| Signed `load.test` receiver events | 300 |

### Post-Run Queue Check

Queue depths should drain after worker processing:

| Queue | wait | active | delayed | failed |
| --- | ---: | ---: | ---: | ---: |
| message-delivery | 0 | 0 | 0 | 0 |
| webhook-delivery | 0 | 0 | 0 | 0 |

### Load Profiles

The message baseline profile is intentionally below the default local API-key
quota. Higher-throughput experiments should either raise the local rate limit or
treat 429 responses as the expected throttle signal. The webhook stress script
sends signed payloads and treats only successful receiver responses as passing.
