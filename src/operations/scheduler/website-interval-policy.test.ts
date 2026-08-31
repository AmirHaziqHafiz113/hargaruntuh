import { describe, expect, it } from "vitest";

import { isAllowedScheduleIntervalForSource, MIN_WEBSITE_SCHEDULE_INTERVAL_MINUTES } from "./website-interval-policy";

describe("isAllowedScheduleIntervalForSource", () => {
  it("rejects an interval shorter than 6 hours for a web-crawl source", () => {
    expect(isAllowedScheduleIntervalForSource(15, "web-crawl")).toBe(false);
    expect(isAllowedScheduleIntervalForSource(60, "web-crawl")).toBe(false);
    expect(isAllowedScheduleIntervalForSource(180, "web-crawl")).toBe(false);
  });

  it("accepts an interval of exactly 6 hours or longer for a web-crawl source", () => {
    expect(isAllowedScheduleIntervalForSource(MIN_WEBSITE_SCHEDULE_INTERVAL_MINUTES, "web-crawl")).toBe(true);
    expect(isAllowedScheduleIntervalForSource(720, "web-crawl")).toBe(true);
    expect(isAllowedScheduleIntervalForSource(1440, "web-crawl")).toBe(true);
  });

  it("does not restrict any other source type", () => {
    expect(isAllowedScheduleIntervalForSource(15, "api")).toBe(true);
    expect(isAllowedScheduleIntervalForSource(15, "fixture")).toBe(true);
    expect(isAllowedScheduleIntervalForSource(15, "feed")).toBe(true);
  });
});
