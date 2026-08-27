import { describe, expect, it } from "vitest";

import { calculateNextRunAt } from "./next-run";

describe("calculateNextRunAt", () => {
  it("advances by exactly one interval on the normal (on-time) case", () => {
    const result = calculateNextRunAt("2026-08-27T10:00:00.000Z", 60, new Date("2026-08-27T10:00:00.000Z"));

    expect(result).toEqual({ ok: true, nextRunAt: "2026-08-27T11:00:00.000Z" });
  });

  it("does not drift when the scheduler claims a few minutes late", () => {
    // Scheduled 10:00, worker actually claims at 10:07 — next should stay
    // anchored to the 10:00 grid (11:00), never 11:07.
    const result = calculateNextRunAt("2026-08-27T10:00:00.000Z", 60, new Date("2026-08-27T10:07:00.000Z"));

    expect(result).toEqual({ ok: true, nextRunAt: "2026-08-27T11:00:00.000Z" });
  });

  it("jumps straight to the next future occurrence when overdue by several intervals, without catch-up runs", () => {
    // previous next_run_at = 10:00, interval 60min, current = 13:15 -> 14:00,
    // not 11:00/12:00/13:00 in sequence.
    const result = calculateNextRunAt("2026-08-27T10:00:00.000Z", 60, new Date("2026-08-27T13:15:00.000Z"));

    expect(result).toEqual({ ok: true, nextRunAt: "2026-08-27T14:00:00.000Z" });
  });

  it("on an exact boundary, advances to the FOLLOWING slot, not the one that just arrived", () => {
    const result = calculateNextRunAt("2026-08-27T10:00:00.000Z", 60, new Date("2026-08-27T11:00:00.000Z"));

    expect(result).toEqual({ ok: true, nextRunAt: "2026-08-27T12:00:00.000Z" });
  });

  it("the result is always strictly after `now`", () => {
    const now = new Date("2026-08-27T13:15:00.000Z");
    const result = calculateNextRunAt("2026-08-27T10:00:00.000Z", 60, now);

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(Date.parse(result.nextRunAt)).toBeGreaterThan(now.getTime());
    }
  });

  it("rejects a zero interval", () => {
    expect(calculateNextRunAt("2026-08-27T10:00:00.000Z", 0, new Date())).toEqual({
      ok: false,
      reason: "invalid_interval",
    });
  });

  it("rejects a negative interval", () => {
    expect(calculateNextRunAt("2026-08-27T10:00:00.000Z", -30, new Date())).toEqual({
      ok: false,
      reason: "invalid_interval",
    });
  });

  it("rejects an interval below the enforced minimum", () => {
    expect(calculateNextRunAt("2026-08-27T10:00:00.000Z", 5, new Date())).toEqual({
      ok: false,
      reason: "invalid_interval",
    });
  });

  it("rejects an unparseable previous timestamp", () => {
    expect(calculateNextRunAt("not-a-date", 60, new Date())).toEqual({
      ok: false,
      reason: "invalid_previous_time",
    });
  });
});
