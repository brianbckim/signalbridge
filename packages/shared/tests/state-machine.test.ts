import { describe, expect, it } from "vitest";
import { canTransition, isCancelable, isTerminal, nextStatusForProviderEvent } from "../src/state-machine/index";

describe("notification state machine", () => {
  it("allows required forward transitions", () => {
    expect(canTransition("accepted", "queued")).toBe(true);
    expect(canTransition("queued", "sending")).toBe(true);
    expect(canTransition("sending", "sent")).toBe(true);
    expect(canTransition("sent", "delivered")).toBe(true);
    expect(canTransition("sending", "retry_scheduled")).toBe(true);
    expect(canTransition("retry_scheduled", "queued")).toBe(true);
  });

  it("rejects terminal regression", () => {
    expect(isTerminal("delivered")).toBe(true);
    expect(canTransition("delivered", "sending")).toBe(false);
    expect(nextStatusForProviderEvent("delivered", "bounced")).toMatchObject({ late: true, status: null });
  });

  it("allows cancel only from queued", () => {
    expect(isCancelable("queued")).toBe(true);
    expect(isCancelable("sending")).toBe(false);
  });
});
