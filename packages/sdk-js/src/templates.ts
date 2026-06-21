import type { SignalBridgeClient } from "./client";

export type CreateTemplateInput = {
  name: string;
  channel?: "email";
  subjectTemplate: string;
  bodyTemplate: string;
};

export type UpdateTemplateInput = {
  subjectTemplate?: string;
  bodyTemplate?: string;
};

export class TemplatesResource {
  constructor(private readonly client: SignalBridgeClient) {}

  list() {
    return this.client.request("/v1/templates");
  }

  create(input: CreateTemplateInput) {
    return this.client.request("/v1/templates", {
      method: "POST",
      body: {
        name: input.name,
        channel: input.channel ?? "email",
        subject_template: input.subjectTemplate,
        body_template: input.bodyTemplate
      }
    });
  }

  retrieve(templateId: string) {
    return this.client.request(`/v1/templates/${templateId}`);
  }

  update(templateId: string, input: UpdateTemplateInput) {
    return this.client.request(`/v1/templates/${templateId}`, {
      method: "PATCH",
      body: {
        subject_template: input.subjectTemplate,
        body_template: input.bodyTemplate
      }
    });
  }

  preview(templateId: string, templateData: Record<string, unknown> = {}) {
    return this.client.request(`/v1/templates/${templateId}/preview`, {
      method: "POST",
      body: { template_data: templateData }
    });
  }

  archive(templateId: string) {
    return this.client.request(`/v1/templates/${templateId}`, { method: "DELETE" });
  }
}
