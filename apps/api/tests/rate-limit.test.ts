import { describe, expect, it } from "vitest";
import { SignalBridgeError } from "@signalbridge/shared";
import { consumeFixedWindow } from "../src/middleware/rate-limit";

class FakeRedis {
  values = new Map<string, number>();
  async incr(key: string) {
    const next = (this.values.get(key) ?? 0) + 1;
    this.values.set(key, next);
    return next;
  }
  async expire() {
    return 1;
  }
}

describe("rate limiter", () => {
  it("permits requests within limit and blocks excess", async () => {
    const redis = new FakeRedis();
    await expect(consumeFixedWindow(redis as never, "key", 2, 60)).resolves.toMatchObject({ limit: 2, remaining: 1 });
    await expect(consumeFixedWindow(redis as never, "key", 2, 60)).resolves.toMatchObject({ limit: 2, remaining: 0 });
    await expect(consumeFixedWindow(redis as never, "key", 2, 60)).rejects.toBeInstanceOf(SignalBridgeError);
  });
});
