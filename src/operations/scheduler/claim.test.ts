import { describe, expect, it } from "vitest";

import { interpretClaimRows, matchesClaimGuard, type DataSourceScheduleSnapshot } from "./claim-policy";

describe("interpretClaimRows", () => {
  it("claim succeeds when the conditional update matched a row", () => {
    expect(interpretClaimRows([{ id: "11111111-1111-1111-1111-111111111111" }])).toBe("claimed");
  });

  it("claim is lost to another scheduler when the conditional update matched zero rows", () => {
    expect(interpretClaimRows([])).toBe("lost");
  });

  it("treats a null row set (defensive) the same as zero matched rows", () => {
    expect(interpretClaimRows(null)).toBe("lost");
  });
});

describe("matchesClaimGuard", () => {
  const expected = { nextRunAt: "2026-08-27T10:00:00.000Z", scheduleIntervalMinutes: 60 };

  function snapshot(overrides: Partial<DataSourceScheduleSnapshot> = {}): DataSourceScheduleSnapshot {
    return {
      isActive: true,
      scheduleEnabled: true,
      nextRunAt: "2026-08-27T10:00:00.000Z",
      scheduleIntervalMinutes: 60,
      ...overrides,
    };
  }

  it("an unchanged source can claim", () => {
    expect(matchesClaimGuard(snapshot(), expected)).toBe(true);
  });

  it("a source disabled between read and claim loses the claim", () => {
    expect(matchesClaimGuard(snapshot({ scheduleEnabled: false }), expected)).toBe(false);
  });

  it("a source deactivated between read and claim loses the claim", () => {
    expect(matchesClaimGuard(snapshot({ isActive: false }), expected)).toBe(false);
  });

  it("a source whose interval changed between read and claim loses the claim", () => {
    expect(matchesClaimGuard(snapshot({ scheduleIntervalMinutes: 30 }), expected)).toBe(false);
  });

  it("a source another scheduler already claimed (next_run_at already advanced) loses the claim", () => {
    expect(matchesClaimGuard(snapshot({ nextRunAt: "2026-08-27T11:00:00.000Z" }), expected)).toBe(false);
  });
});
