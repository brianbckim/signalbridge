import { describe, expect, it } from "vitest";

function classify(status: number) {
  return status === 429 ? "rate_limited" : status >= 500 ? "transient" : status === 408 ? "timeout" : "permanent";
}

describe("provider error classification", () => {
  it("classifies provider status codes", () => {
    expect(classify(429)).toBe("rate_limited");
    expect(classify(503)).toBe("transient");
    expect(classify(408)).toBe("timeout");
    expect(classify(400)).toBe("permanent");
  });
});
