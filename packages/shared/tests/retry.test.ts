import { describe, expect, it, vi } from "vitest";
import { retryDelayMs } from "../src/retry/index";

describe("retry policy", () => {
  it("honors retry-after seconds", () => {
    expect(retryDelayMs(3, { retryAfterSeconds: 7 })).toBe(7000);
  });

  it("uses exponential schedule with jitter", () => {
    vi.spyOn(Math, "random").mockReturnValue(0.5);
    expect(retryDelayMs(2)).toBe(30_000);
    expect(retryDelayMs(3)).toBe(120_000);
    vi.restoreAllMocks();
  });
});
