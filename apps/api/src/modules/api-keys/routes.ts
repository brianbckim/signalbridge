import type { FastifyInstance } from "fastify";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import {
  DEFAULT_SCOPES,
  generateApiKey,
  hashApiKey,
  makeId,
  SignalBridgeError,
} from "@signalbridge/shared";
import { getEnv } from "../../config/env";
import { prisma } from "../../db/prisma";
import { getDashboardActor } from "../auth/context";
import { requireRole } from "../../utils/rbac";

const keySchema = z.object({
  name: z.string().min(1).max(120),
  scopes: z
    .array(z.enum(DEFAULT_SCOPES))
    .min(1)
    .default([...DEFAULT_SCOPES]),
});

export async function registerApiKeyRoutes(app: FastifyInstance) {
  app.get("/v1/api-keys", async (request) => {
    const actor = await getDashboardActor(request);
    const keys = await prisma.apiKey.findMany({
      where: { workspace_id: actor.workspaceId },
      orderBy: { created_at: "desc" },
    });
    return {
      data: keys.map((key) => ({
        id: key.id,
        name: key.name,
        key_prefix: key.key_prefix,
        scopes: key.scopes,
        status: key.status,
        last_used_at: key.last_used_at,
        expires_at: key.expires_at,
        created_at: key.created_at,
      })),
    };
  });

  app.post("/v1/api-keys", async (request) => {
    const actor = await getDashboardActor(request);
    requireRole(actor.role, "developer");
    const body = keySchema.parse(request.body);
    const { raw, prefix } = generateApiKey();
    const key = await prisma.apiKey.create({
      data: {
        id: makeId("key"),
        workspace_id: actor.workspaceId,
        name: body.name,
        key_prefix: prefix,
        key_hash: hashApiKey(raw, getEnv().API_KEY_HASH_SECRET),
        scopes: body.scopes,
        status: "active",
        created_by: actor.userId,
      },
    });
    await prisma.auditLog.create({
      data: {
        id: makeId("aud"),
        workspace_id: actor.workspaceId,
        actor_type: "user",
        actor_id: actor.userId,
        action: "api_key.created",
        target_type: "api_key",
        target_id: key.id,
        metadata_json: { key_prefix: key.key_prefix, scopes: body.scopes },
      },
    });
    return {
      id: key.id,
      name: key.name,
      key_prefix: key.key_prefix,
      scopes: key.scopes,
      raw_key: raw,
      created_at: key.created_at,
    };
  });

  app.delete("/v1/api-keys/:id", async (request) => {
    const actor = await getDashboardActor(request);
    requireRole(actor.role, "developer");
    const params = z.object({ id: z.string() }).parse(request.params);
    const key = await prisma.apiKey.findFirst({
      where: { id: params.id, workspace_id: actor.workspaceId },
    });
    if (!key)
      throw new SignalBridgeError(
        "resource_not_found",
        "API key not found.",
        404,
      );
    const updated = await prisma.apiKey.update({
      where: { id: key.id },
      data: { status: "revoked", revoked_at: new Date() },
    });
    await prisma.auditLog.create({
      data: {
        id: makeId("aud"),
        workspace_id: actor.workspaceId,
        actor_type: "user",
        actor_id: actor.userId,
        action: "api_key.revoked",
        target_type: "api_key",
        target_id: key.id,
      },
    });
    return { id: updated.id, status: updated.status };
  });

  app.post("/v1/api-keys/:id/rotate", async (request) => {
    const actor = await getDashboardActor(request);
    requireRole(actor.role, "developer");
    const params = z.object({ id: z.string() }).parse(request.params);
    const existing = await prisma.apiKey.findFirst({
      where: { id: params.id, workspace_id: actor.workspaceId },
    });
    if (!existing)
      throw new SignalBridgeError(
        "resource_not_found",
        "API key not found.",
        404,
      );
    const { raw, prefix } = generateApiKey();
    const result = await prisma.$transaction(async (tx) => {
      await tx.apiKey.update({
        where: { id: existing.id },
        data: { status: "revoked", revoked_at: new Date() },
      });
      const replacement = await tx.apiKey.create({
        data: {
          id: makeId("key"),
          workspace_id: actor.workspaceId,
          name: `${existing.name} (rotated)`,
          key_prefix: prefix,
          key_hash: hashApiKey(raw, getEnv().API_KEY_HASH_SECRET),
          scopes: existing.scopes as Prisma.InputJsonValue,
          status: "active",
          created_by: actor.userId,
        },
      });
      await tx.auditLog.create({
        data: {
          id: makeId("aud"),
          workspace_id: actor.workspaceId,
          actor_type: "user",
          actor_id: actor.userId,
          action: "api_key.rotated",
          target_type: "api_key",
          target_id: replacement.id,
          metadata_json: { previous_key_id: existing.id },
        },
      });
      return replacement;
    });
    return {
      id: result.id,
      name: result.name,
      key_prefix: result.key_prefix,
      scopes: result.scopes,
      raw_key: raw,
      created_at: result.created_at,
    };
  });
}
