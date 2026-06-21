# Observability

## Logs

Services use Pino structured logs with service names and request IDs where available. Sensitive fields are redacted.

## Metrics

Prometheus metrics include HTTP request counts/durations, auth failures, rate limit events, idempotency hits, notification counts, delivery attempts, retries, dead letters, outbox pending/publish failures, queue jobs, webhook delivery failures, provider requests, provider latency, and timeouts.

## Traces

Each Node service initializes the OpenTelemetry SDK with auto-instrumentations. Local trace export can be added by configuring an OTLP collector.

## Health Checks

- `/healthz`: liveness.
- `/readyz`: API database and Redis readiness.
- `/metrics`: Prometheus text format.

## Alerts

Alert on growing outbox pending count, high provider errors, webhook failure spikes, stale worker heartbeats, and elevated API latency.

## Dashboards

Grafana provisioning loads a SignalBridge overview dashboard connected to Prometheus.
