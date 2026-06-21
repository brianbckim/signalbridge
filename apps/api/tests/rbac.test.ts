import { describe, expect, it } from "vitest";
import { SignalBridgeError } from "@signalbridge/shared";
import { requireRole } from "../src/utils/rbac";

describe("RBAC", () => {
  it("allows higher roles to perform lower role actions", () => {
    expect(() => requireRole("owner", "developer")).not.toThrow();
    expect(() => requireRole("admin", "viewer")).not.toThrow();
  });

  it("rejects insufficient roles", () => {
    expect(() => requireRole("viewer", "developer")).toThrow(SignalBridgeError);
  });
});
