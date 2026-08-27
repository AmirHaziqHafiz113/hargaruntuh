import { describe, expect, it } from "vitest";

import { isAllowedScheduleInterval, SCHEDULE_INTERVAL_OPTIONS } from "./intervals";

describe("isAllowedScheduleInterval", () => {
  it("accepts every value in the allowlist", () => {
    for (const option of SCHEDULE_INTERVAL_OPTIONS) {
      expect(isAllowedScheduleInterval(option.minutes)).toBe(true);
    }
  });

  it("rejects 10 minutes", () => {
    expect(isAllowedScheduleInterval(10)).toBe(false);
  });

  it("rejects 45 minutes", () => {
    expect(isAllowedScheduleInterval(45)).toBe(false);
  });

  it("rejects a negative value", () => {
    expect(isAllowedScheduleInterval(-60)).toBe(false);
  });

  it("rejects zero", () => {
    expect(isAllowedScheduleInterval(0)).toBe(false);
  });

  it("rejects an arbitrary value outside the allowlist even if otherwise sane", () => {
    expect(isAllowedScheduleInterval(1500)).toBe(false);
  });

  it("rejects a non-integer number", () => {
    expect(isAllowedScheduleInterval(60.5)).toBe(false);
  });

  it("rejects NaN", () => {
    expect(isAllowedScheduleInterval(Number.NaN)).toBe(false);
  });

  it("rejects an arbitrary browser string, even one that looks numeric", () => {
    expect(isAllowedScheduleInterval("60")).toBe(false);
    expect(isAllowedScheduleInterval("sixty")).toBe(false);
  });

  it("rejects null/undefined", () => {
    expect(isAllowedScheduleInterval(null)).toBe(false);
    expect(isAllowedScheduleInterval(undefined)).toBe(false);
  });
});
