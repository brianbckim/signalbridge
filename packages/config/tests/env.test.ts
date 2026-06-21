import { afterEach, describe, expect, it } from "vitest";
import { getEnv } from "../src/env";

const requiredEnv = {
  DATABASE_URL:
    "postgresql://signalbridge:signalbridge@localhost:5432/signalbridge",
  REDIS_URL: "redis://localhost:6379",
  DASHBOARD_JWT_SECRET: "x".repeat(32),
  API_KEY_HASH_SECRET: "y".repeat(32),
  ENCRYPTION_KEY_BASE64: "z".repeat(32),
  PROVIDER_CALLBACK_SECRET: "w".repeat(32),
} satisfies NodeJS.ProcessEnv;

const restoredKeys = [
  ...Object.keys(requiredEnv),
  "ALLOW_LOCAL_WEBHOOKS",
] as const;
const originalEnv = Object.fromEntries(
  restoredKeys.map((key) => [key, process.env[key]]),
);

describe("environment parsing", () => {
  afterEach(() => {
    for (const key of restoredKeys) {
      const value = originalEnv[key];
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  it("parses boolean environment strings explicitly", () => {
    expect(
      getEnv({ ...requiredEnv, ALLOW_LOCAL_WEBHOOKS: "false" })
        .ALLOW_LOCAL_WEBHOOKS,
    ).toBe(false);
    expect(
      getEnv({ ...requiredEnv, ALLOW_LOCAL_WEBHOOKS: "true" })
        .ALLOW_LOCAL_WEBHOOKS,
    ).toBe(true);
    expect(
      getEnv({ ...requiredEnv, ALLOW_LOCAL_WEBHOOKS: "0" })
        .ALLOW_LOCAL_WEBHOOKS,
    ).toBe(false);
    expect(
      getEnv({ ...requiredEnv, ALLOW_LOCAL_WEBHOOKS: "1" })
        .ALLOW_LOCAL_WEBHOOKS,
    ).toBe(true);
  });

  it("rejects ambiguous boolean environment strings", () => {
    expect(() =>
      getEnv({ ...requiredEnv, ALLOW_LOCAL_WEBHOOKS: "nope" }),
    ).toThrow(/ALLOW_LOCAL_WEBHOOKS/);
  });

  it("re-parses cached process env when a schema-backed key changes", () => {
    Object.assign(process.env, requiredEnv);
    process.env.ALLOW_LOCAL_WEBHOOKS = "true";
    expect(getEnv().ALLOW_LOCAL_WEBHOOKS).toBe(true);

    process.env.ALLOW_LOCAL_WEBHOOKS = "false";
    expect(getEnv().ALLOW_LOCAL_WEBHOOKS).toBe(false);
  });
});
