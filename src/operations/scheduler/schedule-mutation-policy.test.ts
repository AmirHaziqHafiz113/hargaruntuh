import { describe, expect, it } from "vitest";

import { LOCAL_FIXTURE_SOURCE_SLUG } from "@/ingestion/adapters/local-fixture-adapter";

import {
  checkDisableScheduleEligibility,
  checkEnableScheduleEligibility,
  checkUpdateIntervalEligibility,
  isAuthorizedToModifySchedule,
} from "./schedule-mutation-policy";

const SCHEDULABLE = () => ({ schedulable: true as const });

describe("isAuthorizedToModifySchedule", () => {
  it("a regular admin cannot modify schedule", () => {
    expect(isAuthorizedToModifySchedule("admin")).toBe(false);
  });

  it("a super_admin can modify schedule", () => {
    expect(isAuthorizedToModifySchedule("super_admin")).toBe(true);
  });
});

describe("checkEnableScheduleEligibility", () => {
  it("an inactive source cannot be enabled", () => {
    expect(
      checkEnableScheduleEligibility({ isActive: false, slug: LOCAL_FIXTURE_SOURCE_SLUG, scheduleEnabled: false })
    ).toBe("source_inactive");
  });

  it("a non-schedulable source cannot be enabled (local-fixture, real registry)", () => {
    expect(
      checkEnableScheduleEligibility({ isActive: true, slug: LOCAL_FIXTURE_SOURCE_SLUG, scheduleEnabled: false })
    ).toBe("source_not_schedulable");
  });

  it("a registered-but-unconfigured source (e.g. shopee-my before SHOPEE_MY_PROVIDER is set) cannot be enabled", () => {
    expect(
      checkEnableScheduleEligibility(
        { isActive: true, slug: "shopee-my", scheduleEnabled: false },
        () => ({ schedulable: false, reason: "not_configured" })
      )
    ).toBe("source_not_configured");
  });

  it("a disabled, schedulable, active source can be enabled", () => {
    expect(
      checkEnableScheduleEligibility(
        { isActive: true, slug: "fake-schedulable-source", scheduleEnabled: false },
        SCHEDULABLE
      )
    ).toBeNull();
  });

  it("an already-enabled source rejects a stale Enable request", () => {
    expect(
      checkEnableScheduleEligibility(
        { isActive: true, slug: "fake-schedulable-source", scheduleEnabled: true },
        SCHEDULABLE
      )
    ).toBe("already_enabled");
  });
});

describe("checkUpdateIntervalEligibility", () => {
  it("an enabled source can change its interval", () => {
    expect(
      checkUpdateIntervalEligibility(
        { isActive: true, slug: "fake-schedulable-source", scheduleEnabled: true },
        SCHEDULABLE
      )
    ).toBeNull();
  });

  it("a disabled source cannot use Change Interval", () => {
    expect(
      checkUpdateIntervalEligibility(
        { isActive: true, slug: "fake-schedulable-source", scheduleEnabled: false },
        SCHEDULABLE
      )
    ).toBe("not_enabled");
  });

  it("an inactive source cannot change its interval", () => {
    expect(
      checkUpdateIntervalEligibility(
        { isActive: false, slug: "fake-schedulable-source", scheduleEnabled: true },
        SCHEDULABLE
      )
    ).toBe("source_inactive");
  });
});

describe("checkDisableScheduleEligibility", () => {
  it("an enabled source can be disabled", () => {
    expect(checkDisableScheduleEligibility({ scheduleEnabled: true })).toBeNull();
  });

  it("an already-disabled source rejects a stale Disable request", () => {
    expect(checkDisableScheduleEligibility({ scheduleEnabled: false })).toBe("not_enabled");
  });
});
