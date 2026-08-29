import { describe, expect, it, vi } from "vitest";

import { NoopOperationalNotifier } from "./notifier";
import type { OperationalEvent } from "./types";

const sampleEvent: OperationalEvent = {
  id: "00000000-0000-0000-0000-000000000000",
  eventType: "scheduler_tick_failed",
  severity: "critical",
  sourceId: null,
  importRunId: null,
  summary: "Scheduler tick failed unexpectedly.",
  metadata: {},
  occurredAt: "2026-08-28T12:00:00.000Z",
  acknowledgedAt: null,
  acknowledgedBy: null,
};

describe("NoopOperationalNotifier", () => {
  it("resolves without making any network call (no global fetch invocation)", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(() => {
      throw new Error("fetch must not be called by the noop notifier");
    });

    const notifier = new NoopOperationalNotifier();

    await expect(notifier.notify(sampleEvent)).resolves.toBeUndefined();
    expect(fetchSpy).not.toHaveBeenCalled();

    fetchSpy.mockRestore();
  });

  it("never throws, even when called repeatedly", async () => {
    const notifier = new NoopOperationalNotifier();

    await expect(notifier.notify(sampleEvent)).resolves.toBeUndefined();
    await expect(notifier.notify(sampleEvent)).resolves.toBeUndefined();
  });
});
