import type { NotificationStatus } from "../types/index";

export const terminalStatuses = new Set<NotificationStatus>([
  "delivered",
  "failed",
  "suppressed",
  "dead_lettered",
  "canceled"
]);

export const allowedTransitions: Record<NotificationStatus, NotificationStatus[]> = {
  accepted: ["queued", "suppressed"],
  queued: ["sending", "canceled"],
  sending: ["sent", "delivered", "retry_scheduled", "failed", "dead_lettered"],
  sent: ["delivered", "failed"],
  delivered: [],
  retry_scheduled: ["queued", "dead_lettered"],
  failed: [],
  suppressed: [],
  dead_lettered: [],
  canceled: []
};

export function isTerminal(status: NotificationStatus): boolean {
  return terminalStatuses.has(status);
}

export function canTransition(from: NotificationStatus, to: NotificationStatus): boolean {
  return allowedTransitions[from]?.includes(to) ?? false;
}

export function assertTransition(from: NotificationStatus, to: NotificationStatus): void {
  if (!canTransition(from, to)) {
    throw new Error(`Invalid notification status transition ${from} -> ${to}`);
  }
}

export function nextStatusForProviderEvent(
  current: NotificationStatus,
  providerType: "provider_accepted" | "delivered" | "bounced"
): { status: NotificationStatus | null; eventType: string; late: boolean } {
  if (isTerminal(current)) {
    return { status: null, eventType: "notification.late_provider_event_received", late: true };
  }
  if (providerType === "provider_accepted") {
    return { status: null, eventType: "notification.provider_accepted", late: false };
  }
  if (providerType === "delivered") {
    return canTransition(current, "delivered")
      ? { status: "delivered", eventType: "notification.delivered", late: false }
      : { status: null, eventType: "notification.late_provider_event_received", late: true };
  }
  return canTransition(current, "failed")
    ? { status: "failed", eventType: "notification.bounced", late: false }
    : { status: null, eventType: "notification.late_provider_event_received", late: true };
}

export function isCancelable(status: NotificationStatus): boolean {
  return status === "queued";
}
