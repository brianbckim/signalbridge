export class SignalBridgeApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code: string,
    public readonly requestId?: string,
    public readonly details: Record<string, unknown> = {}
  ) {
    super(message);
  }
}
