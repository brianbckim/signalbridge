import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const outputPath = path.join(root, ".env");

const defaults: Record<string, string> = {
  NODE_ENV: "development",
  DATABASE_URL:
    "postgresql://signalbridge:signalbridge@localhost:5432/signalbridge?schema=public",
  REDIS_URL: "redis://localhost:6379",
  API_BASE_URL: "http://localhost:3000",
  API_PUBLIC_BASE_URL: "http://localhost:3000",
  DASHBOARD_URL: "http://localhost:5173",
  DASHBOARD_CORS_ORIGINS: "http://localhost:5173,http://localhost:8080",
  PROVIDER_SIMULATOR_URL: "http://localhost:4000",
  WEBHOOK_RECEIVER_URL:
    "http://webhook-receiver-demo:4100/webhooks/signalbridge",
  WEBHOOK_RECEIVER_SECRET: secret("whsec"),
  PORT: "3000",
  PROVIDER_PORT: "4000",
  WEBHOOK_RECEIVER_PORT: "4100",
  DASHBOARD_JWT_SECRET: secret("jwt"),
  API_KEY_HASH_SECRET: secret("hash"),
  ENCRYPTION_KEY_BASE64: crypto.randomBytes(32).toString("base64"),
  PROVIDER_CALLBACK_SECRET: secret("provider_callback"),
  PROVIDER_ADMIN_TOKEN: secret("provider_admin"),
  ALLOW_LOCAL_WEBHOOKS: "false",
  MESSAGE_RATE_LIMIT_PER_MINUTE: "100",
  WORKSPACE_RATE_LIMIT_PER_HOUR: "1000",
  DELIVERY_MAX_ATTEMPTS: "5",
  WEBHOOK_MAX_ATTEMPTS: "5",
  PROVIDER_TIMEOUT_MS: "2500",
  REAPER_INTERVAL_MS: "10000",
  LOG_LEVEL: "info",
};

if (fs.existsSync(outputPath) && process.argv.includes("--check")) {
  process.exit(0);
}

if (fs.existsSync(outputPath) && !process.argv.includes("--force")) {
  console.log(".env already exists. Use --force to regenerate it.");
  process.exit(0);
}

const body = `${Object.entries(defaults)
  .map(([key, value]) => `${key}=${value}`)
  .join("\n")}\n`;

fs.writeFileSync(outputPath, body, { encoding: "utf8", flag: "w" });
console.log(`Wrote ${outputPath}`);

function secret(prefix: string) {
  return `${prefix}_${crypto.randomBytes(32).toString("base64url")}`;
}
