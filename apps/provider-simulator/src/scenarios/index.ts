import { normalizeAddress } from "@signalbridge/shared";
import { randomUUID } from "node:crypto";

export type Scenario =
  | "success"
  | "bounce"
  | "invalid"
  | "timeout"
  | "flaky"
  | "slow"
  | "duplicate"
  | "outoforder"
  | "never";

const defaultScenarios: Record<string, Scenario> = {
  "success@example.com": "success",
  "bounce@example.com": "bounce",
  "invalid@example.com": "invalid",
  "timeout@example.com": "timeout",
  "flaky@example.com": "flaky",
  "slow@example.com": "slow",
  "duplicate@example.com": "duplicate",
  "outoforder@example.com": "outoforder",
  "never@example.com": "never"
};

const overrides = new Map<string, Scenario>();
const attempts = new Map<string, number>();
const messageIds = new Map<string, string>();

export function scenarioForRecipient(address: string): Scenario {
  const normalized = normalizeAddress(address);
  return overrides.get(normalized) ?? defaultScenarios[normalized] ?? "success";
}

export function setScenario(address: string, scenario: Scenario) {
  overrides.set(normalizeAddress(address), scenario);
}

export function listScenarios() {
  return { defaults: defaultScenarios, overrides: Object.fromEntries(overrides) };
}

export function incrementAttempt(key: string) {
  const next = (attempts.get(key) ?? 0) + 1;
  attempts.set(key, next);
  return next;
}

export function providerMessageIdFor(idempotencyKey: string) {
  const existing = messageIds.get(idempotencyKey);
  if (existing) return existing;
  const generated = `sim_${randomUUID().replaceAll("-", "").slice(0, 24)}`;
  messageIds.set(idempotencyKey, generated);
  return generated;
}
