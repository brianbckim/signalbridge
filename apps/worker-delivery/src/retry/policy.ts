import { nextRetryDate } from "@signalbridge/shared";

export function calculateNextRetry(attemptNumber: number, retryAfterSeconds?: number) {
  return nextRetryDate(attemptNumber, retryAfterSeconds);
}
