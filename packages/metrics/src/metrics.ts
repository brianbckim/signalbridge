import client from "prom-client";

client.collectDefaultMetrics();

export const httpRequestsTotal = new client.Counter({
  name: "http_requests_total",
  help: "Total HTTP requests",
  labelNames: ["service", "method", "route", "status_code"]
});

export const httpRequestDurationSeconds = new client.Histogram({
  name: "http_request_duration_seconds",
  help: "HTTP request duration in seconds",
  labelNames: ["service", "method", "route", "status_code"],
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2, 5]
});

export const counters = {
  apiAuthFailures: new client.Counter({ name: "api_auth_failures_total", help: "API authentication failures" }),
  apiRateLimited: new client.Counter({ name: "api_rate_limited_total", help: "Rate limited API requests" }),
  idempotencyHits: new client.Counter({ name: "idempotency_hits_total", help: "Idempotency cache hits" }),
  notificationsCreated: new client.Counter({ name: "notifications_created_total", help: "Notifications created" }),
  notificationsDelivered: new client.Counter({ name: "notifications_delivered_total", help: "Notifications delivered" }),
  notificationsFailed: new client.Counter({ name: "notifications_failed_total", help: "Notifications failed" }),
  notificationsSuppressed: new client.Counter({ name: "notifications_suppressed_total", help: "Notifications suppressed" }),
  deliveryAttempts: new client.Counter({ name: "delivery_attempts_total", help: "Delivery attempts" }),
  deliveryRetriesScheduled: new client.Counter({
    name: "delivery_retries_scheduled_total",
    help: "Delivery retries scheduled"
  }),
  deliveryDeadLettered: new client.Counter({ name: "delivery_dead_lettered_total", help: "Deliveries dead lettered" }),
  outboxPublishFailures: new client.Counter({
    name: "outbox_publish_failures_total",
    help: "Outbox publish failures"
  }),
  queueJobsProcessed: new client.Counter({
    name: "queue_jobs_processed_total",
    help: "Queue jobs processed",
    labelNames: ["queue"]
  }),
  queueJobsFailed: new client.Counter({
    name: "queue_jobs_failed_total",
    help: "Queue jobs failed",
    labelNames: ["queue"]
  }),
  webhookDeliveries: new client.Counter({ name: "webhook_deliveries_total", help: "Webhook deliveries" }),
  webhookDeliveryFailures: new client.Counter({
    name: "webhook_delivery_failures_total",
    help: "Webhook delivery failures"
  }),
  webhookRetriesScheduled: new client.Counter({
    name: "webhook_retries_scheduled_total",
    help: "Webhook retries scheduled"
  }),
  providerRequests: new client.Counter({ name: "provider_requests_total", help: "Provider simulator requests" }),
  providerErrors: new client.Counter({ name: "provider_errors_total", help: "Provider simulator errors" }),
  providerTimeouts: new client.Counter({ name: "provider_timeouts_total", help: "Provider timeouts" })
};

export const histograms = {
  deliveryAttemptDuration: new client.Histogram({
    name: "delivery_attempt_duration_seconds",
    help: "Delivery attempt duration seconds",
    buckets: [0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10]
  }),
  webhookDeliveryDuration: new client.Histogram({
    name: "webhook_delivery_duration_seconds",
    help: "Webhook delivery duration seconds",
    buckets: [0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10]
  }),
  providerLatency: new client.Histogram({
    name: "provider_latency_seconds",
    help: "Provider latency seconds",
    buckets: [0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10]
  })
};

export const gauges = {
  outboxPending: new client.Gauge({ name: "outbox_pending_total", help: "Pending outbox events" })
};

export async function metricsText(): Promise<string> {
  return client.register.metrics();
}

export function metricsContentType(): string {
  return client.register.contentType;
}
