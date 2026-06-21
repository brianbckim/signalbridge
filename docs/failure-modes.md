# Failure Modes

| Failure | Risk | Detection | Mitigation | Implementation |
|---|---|---|---|---|
| API crash after DB write | Queue work not published | Outbox pending grows | Transactional outbox recovers | `outbox_events` plus worker-outbox |
| Queue publish duplicated | Duplicate worker execution | Queue/job metrics | Idempotent consumers check state | BullMQ `jobId=outbox.id`, terminal checks |
| Client retries POST | Duplicate messages | Idempotency hit metric | Return stored response | `idempotency_keys` |
| Worker crash before provider call | Message stuck sending/queued | Worker heartbeats, stale rows | Reaper re-enqueues or retries | worker-reaper |
| Worker crash after provider accepted before DB update | Provider callback may arrive first | Late provider events | Callback records event; reaper handles stuck sending | provider events and reaper |
| Provider timeout | Unknown provider outcome | timeout metric | Retry with backoff | delivery worker retry policy |
| Provider retry uses unstable idempotency | Duplicate provider operations or flaky scenarios never recover | Attempt history and provider scenario state | Reuse notification ID as provider idempotency key | worker-delivery |
| Provider callback duplicated | Duplicate state changes | provider event unique conflict | Deduplicate by provider event ID | `provider_events` unique index |
| Provider callback out of order | State regression | late event rows | Record without invalid projection regression | state machine policy |
| Webhook endpoint down | Missed customer notifications | webhook failure metrics | Retry, manual replay | webhook worker and replay endpoint |
| Webhook endpoint disabled with pending work | Delivery stays pending forever or sends to an inactive endpoint | Webhook delivery status and audit logs | Claim once, record failed attempt, mark delivery failed without outbound request | webhook worker |
| Manual replay of non-replayable delivery | Duplicate customer side effects | replay audit/API response | Reject pending, sending, succeeded, or disabled-endpoint replay with 409 | webhook replay endpoint |
| Redis unavailable | Rate limit cannot be enforced | readiness and errors | Message API fails closed | rate limiter error path |
| DB unavailable | Platform unavailable | readiness fails | Restart, restore, failover | `/readyz`, runbook |
| Outbox publisher down | Delivery stalls | pending outbox count | Restart worker; rows remain durable | outbox table |
| Template changed after send | Historical mismatch | message snapshot | Store rendered subject/body and template version | notification columns |
| API key leaked | Unauthorized send | audit logs, unusual use | Revoke/rotate key | API key endpoints |
| Logs leak PII | Compliance risk | log review | Redaction and masked responses | logging package |
