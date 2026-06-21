# Security

## API Key Hashing

Raw API keys are shown once. The database stores prefix and HMAC hash only.

## Dashboard Auth

Passwords use Argon2. Sessions are signed JWTs in HttpOnly cookies.

## RBAC

Workspace roles are `owner`, `admin`, `developer`, and `viewer`. Sensitive dashboard actions require developer or admin roles.

## PII Handling

Recipients are encrypted with AES-GCM, hashed for lookup, and masked in API/dashboard responses. Logs redact recipients, bodies, authorization headers, cookies, API hashes, and secrets.

## Webhook Signatures

Webhook secrets are encrypted at rest. Dispatch signs `timestamp.raw_body` with HMAC-SHA256.

## SSRF Prevention

Webhook URLs must use HTTP or HTTPS. Local/private addresses are blocked by default. `ALLOW_LOCAL_WEBHOOKS=true` is a local-development escape hatch for loopback or private test receivers only; metadata, unspecified, multicast, and link-local addresses remain blocked even when that flag is enabled. The webhook worker revalidates endpoint URL safety immediately before dispatch.

## Secrets

`.env.example` contains development values only. Production deployments should use a secret manager and minimum 32-byte signing/encryption secrets.

## Audit Logs

The API and workers write audit logs for API key operations, webhook endpoint operations, webhook delivery creation and dispatch outcomes, template changes, suppressions, member changes, webhook replay, seed completion, and DLQ replay.
