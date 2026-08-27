import { describe, expect, it } from "vitest";

import { createHeartbeatController, isHeartbeatDue } from "./heartbeat";

describe("isHeartbeatDue", () => {
  it("is due immediately when never sent", () => {
    expect(isHeartbeatDue(null, 1_000)).toBe(true);
  });

  it("is not due before 30 seconds have passed", () => {
    expect(isHeartbeatDue(1_000, 1_000 + 29_000)).toBe(false);
  });

  it("is due at exactly 30 seconds", () => {
    expect(isHeartbeatDue(1_000, 1_000 + 30_000)).toBe(true);
  });

  it("is due well past 30 seconds", () => {
    expect(isHeartbeatDue(1_000, 1_000 + 90_000)).toBe(true);
  });
});

describe("createHeartbeatController", () => {
  it("is due on first check, then not due until the interval passes", () => {
    const controller = createHeartbeatController();

    expect(controller.isDue(1_000)).toBe(true);

    controller.markSent(1_000);

    expect(controller.isDue(1_000 + 10_000)).toBe(false);
    expect(controller.isDue(1_000 + 30_000)).toBe(true);
  });
});
