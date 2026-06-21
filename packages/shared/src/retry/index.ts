export function retryDelayMs(
  attemptNumber: number,
  options: { retryAfterSeconds?: number; baseMs?: number; maxMs?: number; jitterRatio?: number } = {}
): number {
  if (options.retryAfterSeconds && options.retryAfterSeconds > 0) {
    return Math.max(1000, Math.floor(options.retryAfterSeconds * 1000));
  }
  const schedule = [0, 30_000, 120_000, 600_000];
  const base = schedule[Math.max(0, attemptNumber - 1)] ?? Math.min(options.maxMs ?? 900_000, (options.baseMs ?? 30_000) * 2 ** attemptNumber);
  const jitterRatio = options.jitterRatio ?? 0.2;
  const jitter = base * jitterRatio * (Math.random() * 2 - 1);
  return Math.max(1000, Math.floor(base + jitter));
}

export function nextRetryDate(attemptNumber: number, retryAfterSeconds?: number): Date {
  return new Date(Date.now() + retryDelayMs(attemptNumber, { retryAfterSeconds }));
}
