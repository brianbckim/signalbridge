import { envSchema, type Env } from "./validation";

let cached: Env | null = null;
let cachedSignature: string | null = null;

export function getEnv(overrides: NodeJS.ProcessEnv = process.env): Env {
  const signature = overrides === process.env ? envSignature(overrides) : null;
  if (cached && overrides === process.env && signature === cachedSignature)
    return cached;
  const parsed = envSchema.safeParse(overrides);
  if (!parsed.success) {
    const message = parsed.error.issues
      .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid environment: ${message}`);
  }
  if (overrides === process.env) {
    cached = parsed.data;
    cachedSignature = signature;
  }
  return parsed.data;
}

function envSignature(env: NodeJS.ProcessEnv) {
  return ENV_CACHE_KEYS.map((key) => `${key}=${env[key] ?? ""}`).join("\n");
}

const ENV_CACHE_KEYS = Object.keys(envSchema.shape);
