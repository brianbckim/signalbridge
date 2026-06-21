import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app";
import { signDashboardToken } from "../src/modules/auth/context";
import { cleanupFixture, createFixture, integrationEnabled, prisma, type TestFixture } from "./helpers";

describe.skipIf(!integrationEnabled)("authorization integration", () => {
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

  it("viewer cannot create templates", async () => {
    await prisma.workspaceMember.update({
      where: { workspace_id_user_id: { workspace_id: fixture!.workspace.id, user_id: fixture!.user.id } },
      data: { role: "viewer" }
    });
    const token = await signDashboardToken({ userId: fixture!.user.id, workspaceId: fixture!.workspace.id });

    const response = await app.inject({
      method: "POST",
      url: "/v1/templates",
      headers: { cookie: `sb_session=${token}` },
      payload: {
        channel: "email",
        name: "Viewer template",
        subject_template: "Hello",
        body_template: "Nope"
      }
    });

    expect(response.statusCode).toBe(403);
    expect(response.json()).toMatchObject({ error: { code: "permission_denied" } });
    expect(await prisma.template.count({ where: { workspace_id: fixture!.workspace.id, name: "Viewer template" } })).toBe(0);
  });

  it("developer cannot invite workspace members", async () => {
    await prisma.workspaceMember.update({
      where: { workspace_id_user_id: { workspace_id: fixture!.workspace.id, user_id: fixture!.user.id } },
      data: { role: "developer" }
    });
    const token = await signDashboardToken({ userId: fixture!.user.id, workspaceId: fixture!.workspace.id });

    const response = await app.inject({
      method: "POST",
      url: "/v1/members",
      headers: { cookie: `sb_session=${token}` },
      payload: {
        email: "new-member@example.com",
        role: "viewer"
      }
    });

    expect(response.statusCode).toBe(403);
    expect(response.json()).toMatchObject({ error: { code: "permission_denied" } });
  });

  it("viewer cannot manage webhooks", async () => {
    await prisma.workspaceMember.update({
      where: { workspace_id_user_id: { workspace_id: fixture!.workspace.id, user_id: fixture!.user.id } },
      data: { role: "viewer" }
    });
    const token = await signDashboardToken({ userId: fixture!.user.id, workspaceId: fixture!.workspace.id });

    const response = await app.inject({
      method: "POST",
      url: "/v1/webhook-endpoints",
      headers: { cookie: `sb_session=${token}` },
      payload: {
        url: "https://1.1.1.1/signalbridge",
        subscribed_events: ["notification.delivered"]
      }
    });

    expect(response.statusCode).toBe(403);
    expect(response.json()).toMatchObject({ error: { code: "permission_denied" } });
  });

  it("viewer cannot manage suppressions or operations", async () => {
    await prisma.workspaceMember.update({
      where: { workspace_id_user_id: { workspace_id: fixture!.workspace.id, user_id: fixture!.user.id } },
      data: { role: "viewer" }
    });
    const token = await signDashboardToken({ userId: fixture!.user.id, workspaceId: fixture!.workspace.id });

    const suppression = await app.inject({
      method: "POST",
      url: "/v1/suppressions",
      headers: { cookie: `sb_session=${token}` },
      payload: { channel: "email", address: "viewer-suppression@example.com", reason: "manual" }
    });
    const operations = await app.inject({
      method: "GET",
      url: "/v1/operations/workers",
      headers: { cookie: `sb_session=${token}` }
    });

    expect(suppression.statusCode).toBe(403);
    expect(operations.statusCode).toBe(403);
  });
});
