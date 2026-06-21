import type { FastifyReply } from "fastify";
import type { RateLimitResult } from "../middleware/rate-limit";

export function setRateLimitHeaders(reply: FastifyReply, result: RateLimitResult) {
  reply.header("X-RateLimit-Limit", String(result.limit));
  reply.header("X-RateLimit-Remaining", String(result.remaining));
  reply.header("X-RateLimit-Reset", String(result.reset));
  if (result.remaining === 0) {
    reply.header("Retry-After", String(Math.max(1, result.reset - Math.floor(Date.now() / 1000))));
  }
}
