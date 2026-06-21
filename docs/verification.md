# Verification

SignalBridge includes reproducible local verification commands for the Docker Compose stack, automated tests, load profiles, and generated demo assets.

## Commands

The verification suite is reproducible with:

- `pnpm portfolio:verify`
- `pnpm smoke`
- `pnpm test:unit`
- `pnpm test:integration`
- `pnpm test:e2e`
- `pnpm typecheck`
- `pnpm lint`
- `pnpm build`
- `pnpm load:test`
- `pnpm load:webhooks`

Demo assets can be regenerated with:

- `pnpm portfolio:assets`

## Coverage

The verification suite exercises the local Docker Compose stack and the automated test layers listed below.

- Docker Compose readiness and the smoke flow.
- Unit tests.
- Integration and worker tests, including replay rejection, disabled webhook endpoint handling, stable provider idempotency across retries, and domain-event audit consistency.
- Playwright dashboard E2E tests and screenshot/video capture.
- Message baseline and signed webhook receiver load profiles documented in `docs/load-test-results.md`.
- Demo asset verification for screenshots, WebM, and optional GIF output when `ffmpeg` is available.
- Typecheck, lint, and build.

## Smoke Test Coverage

The smoke test verifies the main end-to-end delivery path:

- API-key authenticated message creation.
- Idempotent message submission.
- Notification persistence.
- Notification event creation.
- Transactional outbox and queue-backed worker processing.
- Provider simulator callback.
- Delivery status transition to `delivered`.
- Signed webhook delivery.
- Dashboard-readable message state.

## Test Coverage Highlights

The automated suite covers the reliability and platform behaviors that matter most for a notification system:

- Idempotency replay and conflict handling.
- Transactional notification, event, and outbox creation.
- Suppression handling.
- Revoked API key and missing scope rejection.
- Rate limiting.
- Delivery retry and backoff.
- Dead-letter handling, including `retry budget exhausted: ...` status reasons.
- Duplicate provider callback deduplication.
- Out-of-order provider callback handling.
- Stable provider idempotency keys across provider retries.
- Webhook raw-body signing, retry, timestamp replay rejection, active-endpoint-only test sends, manual replay for failed/retry-scheduled deliveries, and replay rejection for pending/sending/succeeded deliveries.
- Disabled webhook endpoints fail claimed queued deliveries without outbound HTTP requests.
- Reaper recovery for due retries and stuck sending states.
- Dashboard E2E flows.
- Seed-output-backed load-test commands, including repeated message load runs with unique idempotency keys.
- Deterministic screenshot and walkthrough video generation.

## Repository Safety

- Local secret output files are ignored.
- Raw generated API keys are not committed.
- `.env` files are ignored.
- `prisma/seed-output.json` is ignored.
- `.signalbridge-portfolio.json` is ignored.
- Screenshots use masked recipients and prefix-only API key display.
- README image links point to generated assets under `docs/assets/`.

## Limitations

- SignalBridge uses a deterministic provider simulator, not a real email provider.
- The project is verified as a Docker Compose local deployment, not a production SaaS.
- Terraform and cloud documentation describe deployment considerations unless applied in a target environment.
- Basic OpenTelemetry instrumentation is included; full trace export requires additional collector/exporter setup.
- Local webhook demos may depend on Docker networking behavior such as `host.docker.internal` depending on OS.
- Demo data is deterministic and designed to show delivered, failed, suppressed, retry, and dead-letter states; it is not production traffic.
