# Scaling

## Architecture

The API, outbox publisher, delivery worker, webhook worker, and reaper can each run horizontally. PostgreSQL stores durable state; Redis stores queues and rate limits.

## Bottlenecks

Primary bottlenecks are PostgreSQL write throughput, Redis queue memory, provider latency, and webhook endpoint latency.

## API Scaling

API instances are stateless except for cookie verification and Redis rate limits. Scale behind a load balancer.

## Worker Scaling

Run multiple delivery and webhook workers. Database locking and BullMQ job reservation coordinate concurrency.

## DB Indexes

Indexes cover workspace/status/date filters, recipient hash lookup, provider message lookup, outbox status, and webhook retry due records.

## Queue Backlog Handling

Increase worker concurrency, scale worker replicas, isolate queues, and alert on pending/outbox growth.

## Rate Limit Scaling

Redis fixed-window counters work locally. For very high throughput, use Redis Cluster or a Lua token-bucket implementation.

## Webhook Scaling

Webhook delivery is embarrassingly parallel. Use per-endpoint concurrency controls and circuit breaking for noisy endpoints in production deployments.

## Queue Migration Path

The transactional outbox can publish to SQS or Kafka instead of BullMQ without changing API database transactions.
