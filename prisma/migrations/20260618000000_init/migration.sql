CREATE TYPE "WorkspacePlan" AS ENUM ('free', 'pro', 'enterprise');
CREATE TYPE "WorkspaceRole" AS ENUM ('owner', 'admin', 'developer', 'viewer');
CREATE TYPE "ApiKeyStatus" AS ENUM ('active', 'revoked', 'expired');
CREATE TYPE "Channel" AS ENUM ('email');
CREATE TYPE "TemplateStatus" AS ENUM ('active', 'archived');
CREATE TYPE "NotificationStatus" AS ENUM ('accepted', 'queued', 'sending', 'sent', 'delivered', 'retry_scheduled', 'failed', 'suppressed', 'dead_lettered', 'canceled');
CREATE TYPE "DeliveryAttemptStatus" AS ENUM ('started', 'succeeded', 'failed', 'retry_scheduled', 'dead_lettered');
CREATE TYPE "ProviderErrorClass" AS ENUM ('transient', 'permanent', 'rate_limited', 'timeout', 'unknown');
CREATE TYPE "IdempotencyStatus" AS ENUM ('processing', 'completed', 'failed');
CREATE TYPE "OutboxStatus" AS ENUM ('pending', 'published', 'failed');
CREATE TYPE "WebhookEndpointStatus" AS ENUM ('active', 'disabled');
CREATE TYPE "WebhookDeliveryStatus" AS ENUM ('pending', 'sending', 'succeeded', 'retry_scheduled', 'failed');
CREATE TYPE "WebhookAttemptStatus" AS ENUM ('started', 'succeeded', 'failed');
CREATE TYPE "SuppressionReason" AS ENUM ('manual', 'bounce', 'complaint', 'unsubscribe');
CREATE TYPE "ActorType" AS ENUM ('user', 'api_key', 'system');

CREATE TABLE "users" (
  "id" TEXT NOT NULL,
  "email" TEXT NOT NULL,
  "password_hash" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "workspaces" (
  "id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "slug" TEXT NOT NULL,
  "plan" "WorkspacePlan" NOT NULL DEFAULT 'free',
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "workspaces_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "workspace_members" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "user_id" TEXT NOT NULL,
  "role" "WorkspaceRole" NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "workspace_members_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "api_keys" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "key_prefix" TEXT NOT NULL,
  "key_hash" TEXT NOT NULL,
  "scopes" JSONB NOT NULL,
  "status" "ApiKeyStatus" NOT NULL DEFAULT 'active',
  "created_by" TEXT,
  "last_used_at" TIMESTAMP(3),
  "expires_at" TIMESTAMP(3),
  "revoked_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "api_keys_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "templates" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "channel" "Channel" NOT NULL DEFAULT 'email',
  "subject_template" TEXT NOT NULL,
  "body_template" TEXT NOT NULL,
  "status" "TemplateStatus" NOT NULL DEFAULT 'active',
  "version" INTEGER NOT NULL DEFAULT 1,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "templates_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "idempotency_keys" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "key" TEXT NOT NULL,
  "method" TEXT NOT NULL,
  "path" TEXT NOT NULL,
  "request_hash" TEXT NOT NULL,
  "response_status" INTEGER,
  "response_body_json" JSONB,
  "resource_type" TEXT,
  "resource_id" TEXT,
  "status" "IdempotencyStatus" NOT NULL,
  "locked_until" TIMESTAMP(3),
  "expires_at" TIMESTAMP(3) NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "idempotency_keys_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "notifications" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "channel" "Channel" NOT NULL DEFAULT 'email',
  "recipient_encrypted" TEXT NOT NULL,
  "recipient_hash" TEXT NOT NULL,
  "recipient_masked" TEXT NOT NULL,
  "template_id" TEXT,
  "template_version" INTEGER,
  "rendered_subject" TEXT NOT NULL,
  "rendered_body" TEXT NOT NULL,
  "metadata_json" JSONB NOT NULL DEFAULT '{}',
  "status" "NotificationStatus" NOT NULL,
  "status_reason" TEXT,
  "priority" INTEGER NOT NULL DEFAULT 0,
  "idempotency_key_id" TEXT,
  "provider" TEXT,
  "provider_message_id" TEXT,
  "attempt_count" INTEGER NOT NULL DEFAULT 0,
  "next_retry_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "first_sent_at" TIMESTAMP(3),
  "delivered_at" TIMESTAMP(3),
  "failed_at" TIMESTAMP(3),
  CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "notification_events" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "notification_id" TEXT NOT NULL,
  "type" TEXT NOT NULL,
  "sequence" INTEGER NOT NULL,
  "payload_json" JSONB NOT NULL DEFAULT '{}',
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "notification_events_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "delivery_attempts" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "notification_id" TEXT NOT NULL,
  "attempt_number" INTEGER NOT NULL,
  "provider" TEXT NOT NULL,
  "provider_request_id" TEXT,
  "provider_message_id" TEXT,
  "status" "DeliveryAttemptStatus" NOT NULL,
  "error_class" "ProviderErrorClass",
  "error_code" TEXT,
  "error_message" TEXT,
  "started_at" TIMESTAMP(3) NOT NULL,
  "completed_at" TIMESTAMP(3),
  "next_retry_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "delivery_attempts_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "outbox_events" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "aggregate_type" TEXT NOT NULL,
  "aggregate_id" TEXT NOT NULL,
  "event_type" TEXT NOT NULL,
  "payload_json" JSONB NOT NULL,
  "queue_name" TEXT NOT NULL,
  "status" "OutboxStatus" NOT NULL DEFAULT 'pending',
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "locked_until" TIMESTAMP(3),
  "published_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "outbox_events_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "webhook_endpoints" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "url" TEXT NOT NULL,
  "description" TEXT,
  "subscribed_events" JSONB NOT NULL,
  "secret_encrypted" TEXT NOT NULL,
  "secret_last_four" TEXT NOT NULL,
  "status" "WebhookEndpointStatus" NOT NULL DEFAULT 'active',
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "webhook_endpoints_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "webhook_deliveries" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "webhook_endpoint_id" TEXT NOT NULL,
  "notification_event_id" TEXT NOT NULL,
  "event_type" TEXT NOT NULL,
  "payload_json" JSONB NOT NULL,
  "status" "WebhookDeliveryStatus" NOT NULL DEFAULT 'pending',
  "attempt_count" INTEGER NOT NULL DEFAULT 0,
  "next_retry_at" TIMESTAMP(3),
  "last_http_status" INTEGER,
  "last_error" TEXT,
  "response_excerpt" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "webhook_deliveries_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "webhook_delivery_attempts" (
  "id" TEXT NOT NULL,
  "webhook_delivery_id" TEXT NOT NULL,
  "attempt_number" INTEGER NOT NULL,
  "status" "WebhookAttemptStatus" NOT NULL,
  "http_status" INTEGER,
  "error_message" TEXT,
  "response_excerpt" TEXT,
  "started_at" TIMESTAMP(3) NOT NULL,
  "completed_at" TIMESTAMP(3),
  CONSTRAINT "webhook_delivery_attempts_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "suppressions" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "channel" "Channel" NOT NULL DEFAULT 'email',
  "address_hash" TEXT NOT NULL,
  "reason" "SuppressionReason" NOT NULL,
  "source" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "suppressions_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "audit_logs" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "actor_type" "ActorType" NOT NULL,
  "actor_id" TEXT,
  "action" TEXT NOT NULL,
  "target_type" TEXT,
  "target_id" TEXT,
  "ip_address" TEXT,
  "user_agent" TEXT,
  "metadata_json" JSONB NOT NULL DEFAULT '{}',
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "provider_events" (
  "id" TEXT NOT NULL,
  "provider" TEXT NOT NULL,
  "provider_event_id" TEXT NOT NULL,
  "provider_message_id" TEXT NOT NULL,
  "notification_id" TEXT,
  "event_type" TEXT NOT NULL,
  "payload_json" JSONB NOT NULL DEFAULT '{}',
  "received_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "provider_events_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "worker_heartbeats" (
  "id" TEXT NOT NULL,
  "service_name" TEXT NOT NULL,
  "instance_id" TEXT NOT NULL,
  "last_seen_at" TIMESTAMP(3) NOT NULL,
  "metadata_json" JSONB NOT NULL DEFAULT '{}',
  CONSTRAINT "worker_heartbeats_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "users_email_key" ON "users"("email");
CREATE UNIQUE INDEX "workspaces_slug_key" ON "workspaces"("slug");
CREATE UNIQUE INDEX "workspace_members_workspace_id_user_id_key" ON "workspace_members"("workspace_id", "user_id");
CREATE INDEX "workspace_members_user_id_idx" ON "workspace_members"("user_id");
CREATE UNIQUE INDEX "api_keys_key_prefix_key" ON "api_keys"("key_prefix");
CREATE INDEX "api_keys_workspace_id_status_idx" ON "api_keys"("workspace_id", "status");
CREATE UNIQUE INDEX "templates_workspace_id_name_version_key" ON "templates"("workspace_id", "name", "version");
CREATE INDEX "templates_workspace_id_status_idx" ON "templates"("workspace_id", "status");
CREATE UNIQUE INDEX "idempotency_keys_workspace_id_method_path_key_key" ON "idempotency_keys"("workspace_id", "method", "path", "key");
CREATE INDEX "idempotency_keys_expires_at_idx" ON "idempotency_keys"("expires_at");
CREATE INDEX "notifications_workspace_id_status_created_at_idx" ON "notifications"("workspace_id", "status", "created_at");
CREATE INDEX "notifications_workspace_id_recipient_hash_idx" ON "notifications"("workspace_id", "recipient_hash");
CREATE INDEX "notifications_provider_message_id_idx" ON "notifications"("provider_message_id");
CREATE UNIQUE INDEX "notification_events_notification_id_sequence_key" ON "notification_events"("notification_id", "sequence");
CREATE INDEX "notification_events_workspace_id_type_created_at_idx" ON "notification_events"("workspace_id", "type", "created_at");
CREATE UNIQUE INDEX "delivery_attempts_notification_id_attempt_number_key" ON "delivery_attempts"("notification_id", "attempt_number");
CREATE INDEX "delivery_attempts_workspace_id_status_created_at_idx" ON "delivery_attempts"("workspace_id", "status", "created_at");
CREATE INDEX "outbox_events_status_created_at_idx" ON "outbox_events"("status", "created_at");
CREATE INDEX "outbox_events_queue_name_status_idx" ON "outbox_events"("queue_name", "status");
CREATE INDEX "webhook_endpoints_workspace_id_status_idx" ON "webhook_endpoints"("workspace_id", "status");
CREATE INDEX "webhook_deliveries_workspace_id_status_created_at_idx" ON "webhook_deliveries"("workspace_id", "status", "created_at");
CREATE INDEX "webhook_deliveries_next_retry_at_idx" ON "webhook_deliveries"("next_retry_at");
CREATE UNIQUE INDEX "webhook_delivery_attempts_webhook_delivery_id_attempt_number_key" ON "webhook_delivery_attempts"("webhook_delivery_id", "attempt_number");
CREATE UNIQUE INDEX "suppressions_workspace_id_channel_address_hash_key" ON "suppressions"("workspace_id", "channel", "address_hash");
CREATE INDEX "audit_logs_workspace_id_created_at_idx" ON "audit_logs"("workspace_id", "created_at");
CREATE UNIQUE INDEX "provider_events_provider_provider_event_id_key" ON "provider_events"("provider", "provider_event_id");
CREATE INDEX "provider_events_provider_message_id_idx" ON "provider_events"("provider_message_id");
CREATE UNIQUE INDEX "worker_heartbeats_service_name_instance_id_key" ON "worker_heartbeats"("service_name", "instance_id");

ALTER TABLE "workspace_members" ADD CONSTRAINT "workspace_members_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "workspace_members" ADD CONSTRAINT "workspace_members_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "api_keys" ADD CONSTRAINT "api_keys_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "api_keys" ADD CONSTRAINT "api_keys_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "templates" ADD CONSTRAINT "templates_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "idempotency_keys" ADD CONSTRAINT "idempotency_keys_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "templates"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_idempotency_key_id_fkey" FOREIGN KEY ("idempotency_key_id") REFERENCES "idempotency_keys"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "notification_events" ADD CONSTRAINT "notification_events_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "notification_events" ADD CONSTRAINT "notification_events_notification_id_fkey" FOREIGN KEY ("notification_id") REFERENCES "notifications"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "delivery_attempts" ADD CONSTRAINT "delivery_attempts_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "delivery_attempts" ADD CONSTRAINT "delivery_attempts_notification_id_fkey" FOREIGN KEY ("notification_id") REFERENCES "notifications"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "outbox_events" ADD CONSTRAINT "outbox_events_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "webhook_endpoints" ADD CONSTRAINT "webhook_endpoints_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "webhook_deliveries" ADD CONSTRAINT "webhook_deliveries_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "webhook_deliveries" ADD CONSTRAINT "webhook_deliveries_webhook_endpoint_id_fkey" FOREIGN KEY ("webhook_endpoint_id") REFERENCES "webhook_endpoints"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "webhook_deliveries" ADD CONSTRAINT "webhook_deliveries_notification_event_id_fkey" FOREIGN KEY ("notification_event_id") REFERENCES "notification_events"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "webhook_delivery_attempts" ADD CONSTRAINT "webhook_delivery_attempts_webhook_delivery_id_fkey" FOREIGN KEY ("webhook_delivery_id") REFERENCES "webhook_deliveries"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "suppressions" ADD CONSTRAINT "suppressions_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "provider_events" ADD CONSTRAINT "provider_events_notification_id_fkey" FOREIGN KEY ("notification_id") REFERENCES "notifications"("id") ON DELETE SET NULL ON UPDATE CASCADE;
