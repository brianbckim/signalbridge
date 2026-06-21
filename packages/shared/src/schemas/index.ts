import { z } from "zod";

export const channelSchema = z.literal("email");
export const metadataSchema = z.record(z.unknown()).default({});

export const createMessageSchema = z.object({
  channel: channelSchema,
  to: z.string().email(),
  template_id: z.string().startsWith("tmpl_"),
  template_data: z.record(z.unknown()).default({}),
  metadata: metadataSchema
});

export const createTemplateSchema = z.object({
  name: z.string().min(1).max(120),
  channel: channelSchema.default("email"),
  subject_template: z.string().min(1).max(500),
  body_template: z.string().min(1).max(10000)
});

export const previewTemplateSchema = z.object({
  template_data: z.record(z.unknown()).default({})
});

export const createWebhookEndpointSchema = z.object({
  url: z.string().url(),
  description: z.string().max(500).optional(),
  subscribed_events: z.array(z.string()).min(1)
});

export const createSuppressionSchema = z.object({
  channel: channelSchema,
  address: z.string().email(),
  reason: z.enum(["manual", "bounce", "complaint", "unsubscribe"]).default("manual")
});
