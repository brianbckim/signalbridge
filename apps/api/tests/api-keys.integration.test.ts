import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_SCOPES } from "@signalbridge/shared";
import { buildApp } from "../src/app";
import { signDashboardToken } from "../src/modules/auth/context";
import {
  cleanupFixture,
  createFixture,
  integrationEnabled,
  prisma,
  type TestFixture,
} from "./helpers";

describe.skipIf(!integrationEnabled)("API key integration", () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let fixture: TestFixture | null = null;

  beforeEach(async () => {
    app = await buildApp();
    fixture = await createFixture();
  });

  afterEach(async () => {
    await app.close();
    await cleanupFixture(fixture);
    fixture = null;
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("defaults dashboard-created API keys to every supported scope", async () => {
    const token = await signDashboardToken({
      userId: fixture!.user.id,
      workspaceId: fixture!.workspace.id,
    });

    const response = await app.inject({
      method: "POST",
      url: "/v1/api-keys",
      headers: { cookie: `sb_session=${token}` },
      payload: { name: "Full scope key" },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ scopes: [...DEFAULT_SCOPES] });
  });

  it("rejects scopes outside the supported contract", async () => {
    const token = await signDashboardToken({
      userId: fixture!.user.id,
      workspaceId: fixture!.workspace.id,
    });

    const response = await app.inject({
      method: "POST",
      url: "/v1/api-keys",
      headers: { cookie: `sb_session=${token}` },
      payload: {
        name: "Invalid scope key",
        scopes: ["messages:read", "admin:everything"],
      },
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({
      error: { code: "invalid_request" },
    });
    expect(
      await prisma.apiKey.count({
        where: {
          workspace_id: fixture!.workspace.id,
          name: "Invalid scope key",
        },
      }),
    ).toBe(0);
  });
});
