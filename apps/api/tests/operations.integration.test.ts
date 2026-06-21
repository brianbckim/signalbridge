import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Prisma } from "@prisma/client";
import { makeId } from "@signalbridge/shared";
import { buildApp } from "../src/app";
import { signDashboardToken } from "../src/modules/auth/context";
import {
  cleanupFixture,
  createFixture,
  integrationEnabled,
  prisma,
  type TestFixture,
} from "./helpers";

describe.skipIf(!integrationEnabled)("operations integration", () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let fixture: TestFixture | null = null;
  const heartbeatIds: string[] = [];

  beforeEach(async () => {
    app = await buildApp();
    fixture = await createFixture();
  });

  afterEach(async () => {
    if (heartbeatIds.length > 0) {
      const ids = heartbeatIds.splice(0);
      await prisma.workerHeartbeat.deleteMany({ where: { id: { in: ids } } });
    }
    await app.close();
    await cleanupFixture(fixture);
    fixture = null;
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("returns each active real worker instance instead of collapsing by service", async () => {
    const now = new Date();
    const stale = new Date(Date.now() - 90_000);
    const token = await signDashboardToken({
      userId: fixture!.user.id,
      workspaceId: fixture!.workspace.id,
    });
    const suffix = makeId("ops").toLowerCase();
    const heartbeats = [
      workerHeartbeat("worker-delivery", `${suffix}-delivery-a`, now),
      workerHeartbeat("worker-delivery", `${suffix}-delivery-b`, now),
      workerHeartbeat("worker-webhooks", `${suffix}-webhooks-a`, now),
      workerHeartbeat("worker-reaper", `${suffix}-stale`, stale),
      workerHeartbeat("worker-delivery", `${suffix}-portfolio-demo`, now, {
        portfolio_demo: true,
      }),
    ];
    heartbeatIds.push(...heartbeats.map((heartbeat) => heartbeat.id));
    await prisma.workerHeartbeat.createMany({ data: heartbeats });

    const response = await app.inject({
      method: "GET",
      url: "/v1/operations/workers",
      headers: { cookie: `sb_session=${token}` },
    });

    expect(response.statusCode).toBe(200);
    const body = response.json() as { data: Array<{ instance_id: string }> };
    const returnedInstances = body.data.map(
      (heartbeat) => heartbeat.instance_id,
    );
    expect(returnedInstances).toEqual(
      expect.arrayContaining([
        `${suffix}-delivery-a`,
        `${suffix}-delivery-b`,
        `${suffix}-webhooks-a`,
      ]),
    );
    expect(returnedInstances).not.toContain(`${suffix}-portfolio-demo`);
    expect(returnedInstances).not.toContain(`${suffix}-stale`);
  });
});

function workerHeartbeat(
  serviceName: string,
  instanceId: string,
  lastSeenAt: Date,
  metadata: Record<string, unknown> = {},
): Prisma.WorkerHeartbeatCreateManyInput {
  return {
    id: makeId("hb"),
    service_name: serviceName,
    instance_id: instanceId,
    last_seen_at: lastSeenAt,
    metadata_json: metadata,
  };
}
