import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

type Scenario = "messages" | "webhooks";

type SeedOutput = Record<string, unknown>;

const scenario = parseScenario(process.argv[2]);
const forwardedArgs = process.argv.slice(3);
const k6Args = forwardedArgs[0] === "--" ? forwardedArgs.slice(1) : forwardedArgs;

try {
  const seed = await readSeedOutput();
  const env = buildEnvironment(scenario, seed);
  const scriptPath =
    scenario === "messages" ? "load-tests/k6/send-messages.js" : "load-tests/k6/webhook-stress.js";

  const child = spawn("k6", ["run", ...k6Args, scriptPath], {
    env,
    stdio: "inherit",
    shell: process.platform === "win32"
  });

  child.on("exit", (code, signal) => {
    if (signal) {
      process.kill(process.pid, signal);
      return;
    }
    process.exit(code ?? 1);
  });

  child.on("error", (error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") {
      console.error("k6 is required to run load tests. Install k6, then rerun this command.");
      process.exit(127);
    }
    console.error(error);
    process.exit(1);
  });
} catch (error) {
  if (error instanceof Error) {
    console.error(error.message);
  } else {
    console.error(String(error));
  }
  process.exit(1);
}

function parseScenario(value: string | undefined): Scenario {
  if (value === "messages" || value === "webhooks") return value;
  console.error("Usage: tsx scripts/run-load-test.ts <messages|webhooks> [k6 run options]");
  process.exit(1);
}

async function readSeedOutput(): Promise<SeedOutput> {
  const seedPath = path.join(process.cwd(), "prisma", "seed-output.json");
  let raw: string;
  try {
    raw = await fs.readFile(seedPath, "utf8");
  } catch (error) {
    if (isNodeError(error) && error.code === "ENOENT") {
      throw new Error("Missing prisma/seed-output.json. Run pnpm db:seed before load tests.");
    }
    throw error;
  }

  try {
    return JSON.parse(raw) as SeedOutput;
  } catch (error) {
    throw new Error(`Could not parse prisma/seed-output.json: ${String(error)}`);
  }
}

function buildEnvironment(scenario: Scenario, seed: SeedOutput): NodeJS.ProcessEnv {
  const loadRunId = `load_${new Date().toISOString().replace(/[^0-9]/g, "")}_${randomUUID().slice(0, 8)}`;
  if (scenario === "messages") {
    return {
      ...process.env,
      SIGNALBRIDGE_API_KEY: envOrSeed("SIGNALBRIDGE_API_KEY", seed, "api_key"),
      SIGNALBRIDGE_TEMPLATE_ID: envOrSeed("SIGNALBRIDGE_TEMPLATE_ID", seed, "order_template_id"),
      SIGNALBRIDGE_LOAD_RUN_ID: process.env.SIGNALBRIDGE_LOAD_RUN_ID ?? loadRunId
    };
  }

  return {
    ...process.env,
    WEBHOOK_RECEIVER_SECRET: envOrSeed("WEBHOOK_RECEIVER_SECRET", seed, "webhook_secret"),
    WEBHOOK_STRESS_RUN_ID: process.env.WEBHOOK_STRESS_RUN_ID ?? loadRunId
  };
}

function envOrSeed(envKey: string, seed: SeedOutput, seedKey: string): string {
  const envValue = process.env[envKey];
  if (envValue) return envValue;
  const seedValue = seed[seedKey];
  if (typeof seedValue === "string" && seedValue.length > 0) return seedValue;
  throw new Error(`Missing ${envKey}. Run pnpm db:seed or set ${envKey} before running load tests.`);
}

function isNodeError(error: unknown): error is NodeJS.ErrnoException {
  return error instanceof Error && "code" in error;
}
