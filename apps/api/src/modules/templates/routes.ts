import type { FastifyInstance } from "fastify";
import { z } from "zod";
import Handlebars from "handlebars";
import { createTemplateSchema, makeId, previewTemplateSchema, SignalBridgeError } from "@signalbridge/shared";
import { prisma } from "../../db/prisma";
import { getAnyActor, getDashboardActor } from "../auth/context";
import { requireRole } from "../../utils/rbac";

const updateTemplateSchema = createTemplateSchema
  .pick({ subject_template: true, body_template: true })
  .partial()
  .extend({
    name: z.never().optional(),
    channel: z.never().optional()
  });

export async function registerTemplateRoutes(app: FastifyInstance) {
  app.get("/v1/templates", async (request) => {
    const actor = await getAnyActor(request, "templates:read");
    const templates = await prisma.template.findMany({
      where: { workspace_id: actor.workspaceId },
      orderBy: { created_at: "desc" }
    });
    return { data: templates };
  });

  app.post("/v1/templates", async (request) => {
    const actor = request.headers.authorization ? await getAnyActor(request, "templates:write") : await getDashboardActor(request);
    if (actor.type === "user") requireRole(actor.role, "developer");
    const body = createTemplateSchema.parse(request.body);
    const template = await prisma.template.create({
      data: {
        id: makeId("tmpl"),
        workspace_id: actor.workspaceId,
        name: body.name,
        channel: body.channel,
        subject_template: body.subject_template,
        body_template: body.body_template,
        status: "active",
        version: 1
      }
    });
    await prisma.auditLog.create({
      data: {
        id: makeId("aud"),
        workspace_id: actor.workspaceId,
        actor_type: actor.type === "user" ? "user" : "api_key",
        actor_id: actor.type === "user" ? actor.userId : actor.apiKeyId,
        action: "template.created",
        target_type: "template",
        target_id: template.id
      }
    });
    return template;
  });

  app.get("/v1/templates/:template_id", async (request) => {
    const actor = await getAnyActor(request, "templates:read");
    const params = z.object({ template_id: z.string() }).parse(request.params);
    const template = await prisma.template.findFirst({ where: { id: params.template_id, workspace_id: actor.workspaceId } });
    if (!template) throw new SignalBridgeError("template_not_found", "Template not found.", 404);
    return template;
  });

  app.patch("/v1/templates/:template_id", async (request) => {
    const actor = request.headers.authorization ? await getAnyActor(request, "templates:write") : await getDashboardActor(request);
    if (actor.type === "user") requireRole(actor.role, "developer");
    const params = z.object({ template_id: z.string() }).parse(request.params);
    const body = updateTemplateSchema.parse(request.body);
    const template = await prisma.template.findFirst({ where: { id: params.template_id, workspace_id: actor.workspaceId } });
    if (!template) throw new SignalBridgeError("template_not_found", "Template not found.", 404);
    const updated = await prisma.$transaction(async (tx) => {
      const latest = await tx.template.aggregate({
        where: { workspace_id: actor.workspaceId, name: template.name },
        _max: { version: true }
      });
      await tx.template.updateMany({
        where: { workspace_id: actor.workspaceId, name: template.name, status: "active" },
        data: { status: "archived" }
      });
      return tx.template.create({
        data: {
          id: makeId("tmpl"),
          workspace_id: actor.workspaceId,
          name: template.name,
          channel: template.channel,
          subject_template: body.subject_template ?? template.subject_template,
          body_template: body.body_template ?? template.body_template,
          status: "active",
          version: (latest._max.version ?? template.version) + 1
        }
      });
    });
    await prisma.auditLog.create({
      data: {
        id: makeId("aud"),
        workspace_id: actor.workspaceId,
        actor_type: actor.type === "user" ? "user" : "api_key",
        actor_id: actor.type === "user" ? actor.userId : actor.apiKeyId,
        action: "template.updated",
        target_type: "template",
        target_id: updated.id,
        metadata_json: { previous_template_id: template.id, version: updated.version }
      }
    });
    return updated;
  });

  app.post("/v1/templates/:template_id/preview", async (request) => {
    const actor = await getAnyActor(request, "templates:read");
    const params = z.object({ template_id: z.string() }).parse(request.params);
    const body = previewTemplateSchema.parse(request.body);
    const template = await prisma.template.findFirst({ where: { id: params.template_id, workspace_id: actor.workspaceId } });
    if (!template) throw new SignalBridgeError("template_not_found", "Template not found.", 404);
    try {
      return {
        subject: Handlebars.compile(template.subject_template)(body.template_data),
        body: Handlebars.compile(template.body_template)(body.template_data)
      };
    } catch (error) {
      throw new SignalBridgeError("template_render_failed", "Template preview failed.", 400, {
        message: error instanceof Error ? error.message : "unknown"
      });
    }
  });

  app.delete("/v1/templates/:template_id", async (request) => {
    const actor = request.headers.authorization ? await getAnyActor(request, "templates:write") : await getDashboardActor(request);
    if (actor.type === "user") requireRole(actor.role, "developer");
    const params = z.object({ template_id: z.string() }).parse(request.params);
    const template = await prisma.template.findFirst({ where: { id: params.template_id, workspace_id: actor.workspaceId } });
    if (!template) throw new SignalBridgeError("template_not_found", "Template not found.", 404);
    const updated = await prisma.template.update({ where: { id: template.id }, data: { status: "archived" } });
    await prisma.auditLog.create({
      data: {
        id: makeId("aud"),
        workspace_id: actor.workspaceId,
        actor_type: actor.type === "user" ? "user" : "api_key",
        actor_id: actor.type === "user" ? actor.userId : actor.apiKeyId,
        action: "template.archived",
        target_type: "template",
        target_id: template.id
      }
    });
    return updated;
  });
}
