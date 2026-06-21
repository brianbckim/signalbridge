import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { createSuppressionSchema, hashAddress, makeId, SignalBridgeError } from "@signalbridge/shared";
import { getEnv } from "../../config/env";
import { prisma } from "../../db/prisma";
import { getAnyActor } from "../auth/context";
import { requireRole } from "../../utils/rbac";

export async function registerSuppressionRoutes(app: FastifyInstance) {
  app.get("/v1/suppressions", async (request) => {
    const actor = await getAnyActor(request, "suppressions:read");
    const suppressions = await prisma.suppression.findMany({
      where: { workspace_id: actor.workspaceId },
      orderBy: { created_at: "desc" }
    });
    return { data: suppressions };
  });

  app.post("/v1/suppressions", async (request) => {
    const actor = await getAnyActor(request, "suppressions:write");
    if (actor.type === "user") requireRole(actor.role, "developer");
    const body = createSuppressionSchema.parse(request.body);
    const suppression = await prisma.suppression.upsert({
      where: {
        workspace_id_channel_address_hash: {
          workspace_id: actor.workspaceId,
          channel: body.channel,
          address_hash: hashAddress(body.address, getEnv().API_KEY_HASH_SECRET)
        }
      },
      update: { reason: body.reason, source: actor.type },
      create: {
        id: makeId("sup"),
        workspace_id: actor.workspaceId,
        channel: body.channel,
        address_hash: hashAddress(body.address, getEnv().API_KEY_HASH_SECRET),
        reason: body.reason,
        source: actor.type
      }
    });
    await prisma.auditLog.create({
      data: {
        id: makeId("aud"),
        workspace_id: actor.workspaceId,
        actor_type: actor.type === "user" ? "user" : "api_key",
        actor_id: actor.type === "user" ? actor.userId : actor.apiKeyId,
        action: "suppression.created",
        target_type: "suppression",
        target_id: suppression.id,
        metadata_json: { reason: body.reason, channel: body.channel }
      }
    });
    return suppression;
  });

  app.delete("/v1/suppressions/:id", async (request) => {
    const actor = await getAnyActor(request, "suppressions:write");
    if (actor.type === "user") requireRole(actor.role, "developer");
    const params = z.object({ id: z.string() }).parse(request.params);
    const suppression = await prisma.suppression.findFirst({ where: { id: params.id, workspace_id: actor.workspaceId } });
    if (!suppression) throw new SignalBridgeError("resource_not_found", "Suppression not found.", 404);
    await prisma.suppression.delete({ where: { id: suppression.id } });
    await prisma.auditLog.create({
      data: {
        id: makeId("aud"),
        workspace_id: actor.workspaceId,
        actor_type: actor.type === "user" ? "user" : "api_key",
        actor_id: actor.type === "user" ? actor.userId : actor.apiKeyId,
        action: "suppression.deleted",
        target_type: "suppression",
        target_id: suppression.id
      }
    });
    return { ok: true };
  });
}
