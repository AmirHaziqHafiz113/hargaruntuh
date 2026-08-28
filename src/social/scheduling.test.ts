import { describe, expect, it } from "vitest";

import { formatUtcForScheduleInput, parseScheduleInput } from "./scheduling";

const NOW = new Date("2026-08-27T04:00:00.000Z"); // 2026-08-27 12:00 MYT

describe("parseScheduleInput — schedule in the future", () => {
  it("converts an MYT datetime-local value to the correct UTC instant", () => {
    // 2026-08-28 20:00 MYT = 2026-08-28 12:00 UTC
    const result = parseScheduleInput("2026-08-28T20:00", NOW);

    expect(result).toEqual({ ok: true, iso: "2026-08-28T12:00:00.000Z" });
  });

  it("accepts a time later the same MYT day, still in the future in UTC", () => {
    // now is 12:00 MYT; 23:00 MYT the same day is still ahead of now.
    const result = parseScheduleInput("2026-08-27T23:00", NOW);

    expect(result.ok).toBe(true);
  });
});

describe("parseScheduleInput — schedule in the past", () => {
  it("rejects a time strictly before now", () => {
    const result = parseScheduleInput("2026-08-26T20:00", NOW);

    expect(result).toEqual({ ok: false, reason: "Cannot schedule in the past." });
  });

  it("rejects a time exactly equal to now", () => {
    // 2026-08-27 12:00 MYT is exactly NOW.
    const result = parseScheduleInput("2026-08-27T12:00", NOW);

    expect(result.ok).toBe(false);
  });
});

describe("parseScheduleInput — malformed input", () => {
  it("rejects an empty string", () => {
    expect(parseScheduleInput("", NOW).ok).toBe(false);
  });

  it("rejects a non-datetime-local string", () => {
    expect(parseScheduleInput("not-a-date", NOW).ok).toBe(false);
  });

  it("rejects an out-of-range calendar date rather than silently normalizing it", () => {
    expect(parseScheduleInput("2026-13-40T99:99", NOW).ok).toBe(false);
  });
});

describe("timezone conversion round-trip", () => {
  it("formatUtcForScheduleInput inverts parseScheduleInput", () => {
    const parsed = parseScheduleInput("2026-09-15T09:30", NOW);

    expect(parsed.ok).toBe(true);

    if (parsed.ok) {
      expect(formatUtcForScheduleInput(parsed.iso)).toBe("2026-09-15T09:30");
    }
  });
});
