export const QUEUES = {
  messageDelivery: "message-delivery",
  webhookDelivery: "webhook-delivery"
} as const;

export const EVENT_TYPES = {
  notificationAccepted: "notification.accepted",
  notificationQueued: "notification.queued",
  notificationSuppressed: "notification.suppressed",
  notificationSending: "notification.sending",
  notificationProviderAccepted: "notification.provider_accepted",
  notificationProviderRejected: "notification.provider_rejected",
  notificationSent: "notification.sent",
  notificationDelivered: "notification.delivered",
  notificationBounced: "notification.bounced",
  notificationRetryScheduled: "notification.retry_scheduled",
  notificationFailed: "notification.failed",
  notificationDeadLettered: "notification.dead_lettered",
  notificationCanceled: "notification.canceled",
  notificationLateProviderEventReceived: "notification.late_provider_event_received",
  webhookDeliveryCreated: "webhook.delivery_created",
  webhookDeliverySucceeded: "webhook.delivery_succeeded",
  webhookDeliveryFailed: "webhook.delivery_failed"
} as const;

export const OUTBOX_EVENT_TYPES = {
  messageDeliveryRequested: "message.delivery_requested",
  webhookDeliveryRequested: "webhook.delivery_requested"
} as const;

export const DEFAULT_SCOPES = [
  "messages:write",
  "messages:read",
  "templates:write",
  "templates:read",
  "webhooks:write",
  "webhooks:read",
  "suppressions:write",
  "suppressions:read",
  "operations:read"
] as const;

export const WORKSPACE_PLAN_LIMITS = {
  free: { messagesPerHour: 100 },
  pro: { messagesPerHour: 1_000 },
  enterprise: { messagesPerHour: 10_000 }
} as const;
