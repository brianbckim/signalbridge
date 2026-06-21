import type { FastifyInstance } from "fastify";
import { prisma } from "../../db/prisma";
import { getAnyActor } from "../auth/context";

export async function registerWorkspaceRoutes(app: FastifyInstance) {
  app.get("/v1/workspaces/current", async (request) => {
    const actor = await getAnyActor(request);
    const workspace = await prisma.workspace.findUniqueOrThrow({ where: { id: actor.workspaceId } });
    return {
      id: workspace.id,
      name: workspace.name,
      slug: workspace.slug,
      plan: workspace.plan,
      created_at: workspace.created_at
    };
  });
}
