import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

function parseEnvFile(filePath: string): Record<string, string> {
  if (!fs.existsSync(filePath)) return {};
  const parsed: Record<string, string> = {};
  for (const rawLine of fs.readFileSync(filePath, "utf8").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const equals = line.indexOf("=");
    if (equals === -1) continue;
    const key = line.slice(0, equals).trim();
    let value = line.slice(equals + 1).trim();
    if ((value.startsWith("\"") && value.endsWith("\"")) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    parsed[key] = value;
  }
  return parsed;
}

const [command, ...args] = process.argv.slice(2);

if (!command) {
  console.error("Usage: tsx scripts/with-env.ts <command> [...args]");
  process.exit(1);
}

const root = process.cwd();
const defaults = parseEnvFile(path.join(root, ".env.example"));
const local = parseEnvFile(path.join(root, ".env"));
const env = withGeneratedSecrets({ ...defaults, ...local, ...process.env });

const child = spawn(command, args, {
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

child.on("error", (error) => {
  console.error(error);
  process.exit(1);
});

function withGeneratedSecrets(env: Record<string, string | undefined>) {
  const next = { ...env } as Record<string, string>;
  for (const key of [
    "DASHBOARD_JWT_SECRET",
    "API_KEY_HASH_SECRET",
    "PROVIDER_CALLBACK_SECRET",
    "PROVIDER_ADMIN_TOKEN",
    "WEBHOOK_RECEIVER_SECRET"
  ]) {
    if (!next[key] || isPlaceholder(next[key])) next[key] = `${key.toLowerCase()}_${crypto.randomBytes(32).toString("base64url")}`;
  }
  if (!next.ENCRYPTION_KEY_BASE64 || isPlaceholder(next.ENCRYPTION_KEY_BASE64)) {
    next.ENCRYPTION_KEY_BASE64 = crypto.randomBytes(32).toString("base64");
  }
  return next;
}

function isPlaceholder(value: string) {
  return value.includes("change_me") || value.includes("<") || value.includes("example_");
}
