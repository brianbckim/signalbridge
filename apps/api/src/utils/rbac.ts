import { SignalBridgeError, type Role } from "@signalbridge/shared";

const rank: Record<Role, number> = {
  viewer: 0,
  developer: 1,
  admin: 2,
  owner: 3
};

export function requireRole(actual: Role, required: Role) {
  if (rank[actual] < rank[required]) {
    throw new SignalBridgeError("permission_denied", "Your workspace role does not permit this action.", 403);
  }
}
