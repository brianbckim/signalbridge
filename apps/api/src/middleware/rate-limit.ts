import type Redis from "ioredis";
import { SignalBridgeError } from "@signalbridge/shared";

export type RateLimitResult = {
  limit: number;
  remaining: number;
  reset: number;
};

export async function consumeFixedWindow(
  redis: Redis,
  key: string,
  limit: number,
  windowSeconds: number
): Promise<RateLimitResult> {
  try {
    const now = Math.floor(Date.now() / 1000);
    const windowStart = now - (now % windowSeconds);
    const redisKey = `rl:${key}:${windowStart}`;
    const count = await redis.incr(redisKey);
    if (count === 1) await redis.expire(redisKey, windowSeconds + 1);
    const reset = windowStart + windowSeconds;
    const remaining = Math.max(0, limit - count);
    if (count > limit) {
      throw new SignalBridgeError("rate_limit_exceeded", "Message send rate limit exceeded.", 429, {
        limit,
        remaining: 0,
        reset
      });
    }
    return { limit, remaining, reset };
  } catch (error) {
    if (error instanceof SignalBridgeError) throw error;
    throw new SignalBridgeError("rate_limiter_unavailable", "Rate limiter is unavailable.", 503);
  }
}
