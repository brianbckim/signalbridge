import { spawnSync } from "node:child_process";

const workerServices = ["worker-outbox", "worker-delivery", "worker-webhooks", "worker-reaper"];

function run(command: string, args: string[], options: { capture?: boolean } = {}) {
  return spawnSync(command, args, {
    encoding: "utf8",
    stdio: options.capture ? ["ignore", "pipe", "pipe"] : "inherit"
  });
}

function runningWorkerContainers() {
  if (process.env.SIGNALBRIDGE_SKIP_COMPOSE_TEST_ISOLATION === "1") return [];
  const result = run(
    "docker",
    [
      "ps",
      "--format",
      "{{.ID}}\t{{.Names}}\t{{.Label \"com.docker.compose.service\"}}\t{{.Label \"com.docker.compose.project\"}}"
    ],
    { capture: true }
  );
  if (result.status !== 0 || !result.stdout) return [];
  return result.stdout
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => {
      const [id = "", name = "", service = "", project = ""] = line.split("\t");
      return { id, name, service, project };
    })
    .filter((container) => workerServices.includes(container.service) && container.name.includes("signalbridge"));
}

const vitestArgs = process.argv.slice(2);
const stopped = runningWorkerContainers();
let exitCode = 1;

try {
  if (stopped.length > 0) {
    const stop = run("docker", ["stop", ...stopped.map((container) => container.id)]);
    if (stop.status !== 0) process.exit(stop.status ?? 1);
  }

  const test = run("tsx", ["scripts/with-env.ts", "vitest", ...vitestArgs]);
  exitCode = test.status ?? 1;
} finally {
  if (stopped.length > 0) {
    const restart = run("docker", ["start", ...stopped.map((container) => container.id)]);
    if (exitCode === 0 && restart.status !== 0) {
      exitCode = restart.status ?? 1;
    }
  }
}

process.exit(exitCode);
