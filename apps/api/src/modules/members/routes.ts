import type { FastifyInstance } from "fastify";
import { z } from "zod";
import argon2 from "argon2";
import { makeId, SignalBridgeError, type Role } from "@signalbridge/shared";
import { prisma } from "../../db/prisma";
import { getDashboardActor } from "../auth/context";
import { requireRole } from "../../utils/rbac";

const memberSchema = z.object({
  email: z.string().email(),
  name: z.string().min(1).optional(),
  role: z.enum(["owner", "admin", "developer", "viewer"]).default("viewer")
});

export async function registerMemberRoutes(app: FastifyInstance) {
  app.get("/v1/members", async (request) => {
    const actor = await getDashboardActor(request);
    const members = await prisma.workspaceMember.findMany({
      where: { workspace_id: actor.workspaceId },
      include: { user: true },
      orderBy: { created_at: "asc" }
    });
    return {
      data: members.map((member) => ({
        id: member.id,
        role: member.role,
        created_at: member.created_at,
        user: { id: member.user.id, email: member.user.email, name: member.user.name }
      }))
    };
  });

  app.post("/v1/members", async (request) => {
    const actor = await getDashboardActor(request);
    requireRole(actor.role, "admin");
    const body = memberSchema.parse(request.body);
    const user = await prisma.user.upsert({
      where: { email: body.email.toLowerCase() },
      update: { name: body.name ?? undefined },
      create: {
        id: makeId("usr"),
        email: body.email.toLowerCase(),
        name: body.name ?? body.email.split("@")[0] ?? "Member",
        password_hash: await argon2.hash(`temporary-${Date.now()}-${Math.random()}`)
      }
    });
    const member = await prisma.workspaceMember.upsert({
      where: { workspace_id_user_id: { workspace_id: actor.workspaceId, user_id: user.id } },
      update: { role: body.role },
      create: {
        id: makeId("mem"),
        workspace_id: actor.workspaceId,
        user_id: user.id,
        role: body.role
      }
    });
    await prisma.auditLog.create({
      data: {
        id: makeId("aud"),
        workspace_id: actor.workspaceId,
        actor_type: "user",
        actor_id: actor.userId,
        action: "member.upsert",
        target_type: "workspace_member",
        target_id: member.id,
        metadata_json: { role: body.role }
      }
    });
    return { id: member.id, role: member.role, user: { id: user.id, email: user.email, name: user.name } };
  });

  app.patch("/v1/members/:id", async (request) => {
    const actor = await getDashboardActor(request);
    requireRole(actor.role, "admin");
    const params = z.object({ id: z.string() }).parse(request.params);
    const body = z.object({ role: z.enum(["owner", "admin", "developer", "viewer"]) }).parse(request.body);
    const member = await prisma.workspaceMember.findFirst({ where: { id: params.id, workspace_id: actor.workspaceId } });
    if (!member) throw new SignalBridgeError("resource_not_found", "Member not found.", 404);
    const updated = await prisma.workspaceMember.update({ where: { id: params.id }, data: { role: body.role } });
    await prisma.auditLog.create({
      data: {
        id: makeId("aud"),
        workspace_id: actor.workspaceId,
        actor_type: "user",
        actor_id: actor.userId,
        action: "member.role_changed",
        target_type: "workspace_member",
        target_id: updated.id,
        metadata_json: { role: body.role }
      }
    });
    return { id: updated.id, role: updated.role as Role };
  });

  app.delete("/v1/members/:id", async (request) => {
    const actor = await getDashboardActor(request);
    requireRole(actor.role, "admin");
    const params = z.object({ id: z.string() }).parse(request.params);
    const member = await prisma.workspaceMember.findFirst({ where: { id: params.id, workspace_id: actor.workspaceId } });
    if (!member) throw new SignalBridgeError("resource_not_found", "Member not found.", 404);
    await prisma.workspaceMember.delete({ where: { id: member.id } });
    await prisma.auditLog.create({
      data: {
        id: makeId("aud"),
        workspace_id: actor.workspaceId,
        actor_type: "user",
        actor_id: actor.userId,
        action: "member.removed",
        target_type: "workspace_member",
        target_id: member.id
      }
    });
    return { ok: true };
  });
}
