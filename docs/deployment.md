# Deployment

## Local

Use Docker Compose. Run migrations and seed before starting the full stack.

## Staging And Production

Recommended AWS mapping:

- API, dashboard, workers, and the included provider simulator: ECS/Fargate.
- PostgreSQL: RDS.
- Redis: ElastiCache.
- Secrets: Secrets Manager.
- Ingress: ALB, with HTTPS/TLS termination added for public deployments.
- Logs: CloudWatch.
- Metrics: Prometheus-compatible collector or managed service.

## Docker Images

Build separate images for the API, worker, dashboard, and provider simulator services. The provider simulator is the provider adapter included with this repository; replace it with a real provider adapter when integrating a live email provider. The webhook receiver demo is for local development, smoke tests, and signature verification examples, not a customer webhook endpoint for production service tasks.

## Env Vars

Use `.env.example` as the local inventory. Production secrets must not be committed. The Terraform environments inject the provider simulator URL through private service discovery; pass `WEBHOOK_RECEIVER_URL` only to local or one-off seeded test runs that need the demo receiver.

## Migrations

Run `pnpm db:deploy` before deploying API/worker code that depends on schema changes.

## Rollback

Deploy database-compatible code first. Roll back services by image tag. Schema rollbacks should be explicit migrations.

## Smoke Tests

For local or seeded staging environments:

```bash
pnpm db:seed
pnpm smoke
```

For production environments, use a dedicated synthetic workspace and API key
instead of running seed data against live customer-facing state.
