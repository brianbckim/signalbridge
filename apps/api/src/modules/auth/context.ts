import type { FastifyRequest } from "fastify";
import { jwtVerify, SignJWT } from "jose";
import { hashApiKey, SignalBridgeError, type Role } from "@signalbridge/shared";
import { getEnv } from "../../config/env";
import { prisma } from "../../db/prisma";

export type ApiActor = {
  type: "api_key";
  workspaceId: string;
  apiKeyId: string;
  scopes: string[];
};

export type UserActor = {
  type: "user";
  userId: string;
  workspaceId: string;
  role: Role;
};

export type Actor = ApiActor | UserActor;

const encoder = new TextEncoder();

export async function signDashboardToken(payload: { userId: string; workspaceId: string }) {
  const env = getEnv();
  return new SignJWT(payload)
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("8h")
    .sign(encoder.encode(env.DASHBOARD_JWT_SECRET));
}

export async function getDashboardActor(request: FastifyRequest): Promise<UserActor> {
  const token = request.cookies?.sb_session;
  if (!token) throw new SignalBridgeError("authentication_required", "Dashboard authentication is required.", 401);
  try {
    const env = getEnv();
    const result = await jwtVerify(token, encoder.encode(env.DASHBOARD_JWT_SECRET));
    const userId = String(result.payload.userId);
    const workspaceId = String(result.payload.workspaceId);
    const membership = await prisma.workspaceMember.findUnique({
      where: { workspace_id_user_id: { workspace_id: workspaceId, user_id: userId } }
    });
    if (!membership) {
      throw new SignalBridgeError("permission_denied", "Workspace membership is required.", 403);
    }
    return {
      type: "user",
      userId,
      workspaceId,
      role: membership.role as Role
    };
  } catch (error) {
    if (error instanceof SignalBridgeError) throw error;
    throw new SignalBridgeError("authentication_required", "Dashboard session is invalid or expired.", 401);
  }
}

export async function getApiActor(request: FastifyRequest, requiredScope?: string): Promise<ApiActor> {
  const header = request.headers.authorization;
  if (!header?.startsWith("Bearer ")) {
    throw new SignalBridgeError("authentication_required", "API key bearer token is required.", 401);
  }
  const raw = header.slice("Bearer ".length).trim();
  const prefix = raw.slice(0, 16);
  const key = await prisma.apiKey.findUnique({ where: { key_prefix: prefix } });
  if (!key) throw new SignalBridgeError("api_key_invalid", "API key is invalid.", 401);
  if (key.status !== "active") {
    throw new SignalBridgeError("api_key_revoked", "API key is not active.", 401);
  }
  if (key.expires_at && key.expires_at < new Date()) {
    await prisma.apiKey.update({ where: { id: key.id }, data: { status: "expired" } }).catch(() => undefined);
    throw new SignalBridgeError("api_key_revoked", "API key has expired.", 401);
  }
  const expected = hashApiKey(raw, getEnv().API_KEY_HASH_SECRET);
  if (expected !== key.key_hash) {
    throw new SignalBridgeError("api_key_invalid", "API key is invalid.", 401);
  }
  const scopes = Array.isArray(key.scopes) ? (key.scopes as string[]) : [];
  if (requiredScope && !scopes.includes(requiredScope)) {
    throw new SignalBridgeError("permission_denied", `API key is missing ${requiredScope} scope.`, 403);
  }
  await prisma.apiKey.update({ where: { id: key.id }, data: { last_used_at: new Date() } });
  return {
    type: "api_key",
    workspaceId: key.workspace_id,
    apiKeyId: key.id,
    scopes
  };
}

export async function getAnyActor(request: FastifyRequest, scope?: string): Promise<Actor> {
  if (request.headers.authorization?.startsWith("Bearer ")) {
    return getApiActor(request, scope);
  }
  return getDashboardActor(request);
}
