import { z } from "zod";

const booleanEnv = z.preprocess((value) => {
  if (typeof value !== "string") return value;
  const normalized = value.trim().toLowerCase();
  if (normalized === "true" || normalized === "1") return true;
  if (normalized === "false" || normalized === "0") return false;
  return value;
}, z.boolean());

export const envSchema = z.object({
  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default("development"),
  DATABASE_URL: z.string().url(),
  REDIS_URL: z.string().url(),
  API_BASE_URL: z.string().url().default("http://localhost:3000"),
  DASHBOARD_URL: z.string().url().default("http://localhost:5173"),
  PROVIDER_SIMULATOR_URL: z.string().url().default("http://localhost:4000"),
  WEBHOOK_RECEIVER_URL: z
    .string()
    .url()
    .default("http://localhost:4100/webhooks/signalbridge"),
  DASHBOARD_CORS_ORIGINS: z.string().optional(),
  PORT: z.coerce.number().int().positive().default(3000),
  PROVIDER_PORT: z.coerce.number().int().positive().default(4000),
  WEBHOOK_RECEIVER_PORT: z.coerce.number().int().positive().default(4100),
  DASHBOARD_JWT_SECRET: z.string().min(32),
  API_KEY_HASH_SECRET: z.string().min(32),
  ENCRYPTION_KEY_BASE64: z.string().min(32),
  PROVIDER_CALLBACK_SECRET: z.string().min(32),
  PROVIDER_ADMIN_TOKEN: z.string().min(32).optional(),
  ALLOW_LOCAL_WEBHOOKS: booleanEnv.default(false),
  MESSAGE_RATE_LIMIT_PER_MINUTE: z.coerce
    .number()
    .int()
    .positive()
    .default(100),
  WORKSPACE_RATE_LIMIT_PER_HOUR: z.coerce
    .number()
    .int()
    .positive()
    .default(1000),
  DELIVERY_MAX_ATTEMPTS: z.coerce.number().int().positive().default(5),
  WEBHOOK_MAX_ATTEMPTS: z.coerce.number().int().positive().default(5),
  PROVIDER_TIMEOUT_MS: z.coerce.number().int().positive().default(2500),
  REAPER_INTERVAL_MS: z.coerce.number().int().positive().default(10000),
  LOG_LEVEL: z.string().default("info"),
});

export type Env = z.infer<typeof envSchema>;
