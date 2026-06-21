import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { createLogger } from "@signalbridge/logging";
import { getEnv } from "./config/env";
import { startTracing, stopTracing } from "./observability/tracing";
import { runReaperOnce, updateHeartbeat } from "./scheduled-retries/index";

startTracing("signalbridge-worker-reaper");

const env = getEnv();
const logger = createLogger("worker-reaper");
const prisma = new PrismaClient();
const instanceId = randomUUID();

let running = false;
let lastResult: Record<string, unknown> = {};

async function tick() {
  if (running) return;
  running = true;
  try {
    lastResult = await runReaperOnce(prisma);
    await updateHeartbeat(prisma, instanceId, lastResult);
  } catch (error) {
    logger.error({ err: error }, "Reaper pass failed");
  } finally {
    running = false;
  }
}

const interval = setInterval(() => void tick(), env.REAPER_INTERVAL_MS);
void tick();

async function shutdown() {
  clearInterval(interval);
  await prisma.$disconnect();
  await stopTracing();
  process.exit(0);
}

process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());
