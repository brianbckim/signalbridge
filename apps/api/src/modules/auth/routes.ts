import type { FastifyInstance, FastifyReply } from "fastify";
import argon2 from "argon2";
import { z } from "zod";
import { makeId, SignalBridgeError } from "@signalbridge/shared";
import { getEnv } from "../../config/env";
import { prisma } from "../../db/prisma";
import { getDashboardActor, signDashboardToken } from "./context";

const credentialsSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8),
  name: z.string().min(1).max(120).optional(),
  workspace_name: z.string().min(1).max(120).optional()
});

function setSessionCookie(reply: FastifyReply, token: string) {
  const env = getEnv();
  reply.setCookie("sb_session", token, {
    httpOnly: true,
    sameSite: "lax",
    secure: env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 8
  });
}

export async function registerAuthRoutes(app: FastifyInstance) {
  app.post("/auth/register", async (request, reply) => {
    const body = credentialsSchema.parse(request.body);
    const existing = await prisma.user.findUnique({ where: { email: body.email.toLowerCase() } });
    if (existing) throw new SignalBridgeError("invalid_request", "A user with this email already exists.", 409);

    const password_hash = await argon2.hash(body.password);
    const slugBase = (body.workspace_name ?? body.name ?? body.email.split("@")[0] ?? "workspace")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/(^-|-$)/g, "");

    const result = await prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          id: makeId("usr"),
          email: body.email.toLowerCase(),
          password_hash,
          name: body.name ?? body.email.split("@")[0] ?? "Developer"
        }
      });
      const workspace = await tx.workspace.create({
        data: {
          id: makeId("ws"),
          name: body.workspace_name ?? `${user.name}'s Workspace`,
          slug: `${slugBase}-${Date.now().toString(36)}`,
          plan: "free"
        }
      });
      await tx.workspaceMember.create({
        data: {
          id: makeId("mem"),
          workspace_id: workspace.id,
          user_id: user.id,
          role: "owner"
        }
      });
      return { user, workspace };
    });

    const token = await signDashboardToken({ userId: result.user.id, workspaceId: result.workspace.id });
    setSessionCookie(reply, token);
    return {
      user: { id: result.user.id, email: result.user.email, name: result.user.name },
      workspace: { id: result.workspace.id, name: result.workspace.name, slug: result.workspace.slug }
    };
  });

  app.post("/auth/login", async (request, reply) => {
    const body = credentialsSchema.pick({ email: true, password: true }).parse(request.body);
    const user = await prisma.user.findUnique({ where: { email: body.email.toLowerCase() } });
    if (!user || !(await argon2.verify(user.password_hash, body.password))) {
      throw new SignalBridgeError("authentication_required", "Email or password is incorrect.", 401);
    }
    const membership = await prisma.workspaceMember.findFirst({
      where: { user_id: user.id },
      orderBy: { created_at: "asc" },
      include: { workspace: true }
    });
    if (!membership) throw new SignalBridgeError("permission_denied", "User is not a member of a workspace.", 403);
    const token = await signDashboardToken({ userId: user.id, workspaceId: membership.workspace_id });
    setSessionCookie(reply, token);
    return {
      user: { id: user.id, email: user.email, name: user.name },
      workspace: {
        id: membership.workspace.id,
        name: membership.workspace.name,
        slug: membership.workspace.slug,
        role: membership.role
      }
    };
  });

  app.post("/auth/logout", async (_request, reply) => {
    reply.clearCookie("sb_session", { path: "/" });
    return { ok: true };
  });

  app.get("/auth/me", async (request) => {
    const actor = await getDashboardActor(request);
    const user = await prisma.user.findUniqueOrThrow({ where: { id: actor.userId } });
    const workspace = await prisma.workspace.findUniqueOrThrow({ where: { id: actor.workspaceId } });
    return {
      user: { id: user.id, email: user.email, name: user.name },
      workspace: { id: workspace.id, name: workspace.name, slug: workspace.slug, role: actor.role }
    };
  });
}
