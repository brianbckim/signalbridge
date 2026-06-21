import { nextRetryDate } from "@signalbridge/shared";

export function webhookNextRetry(attemptNumber: number) {
  return nextRetryDate(attemptNumber);
}
