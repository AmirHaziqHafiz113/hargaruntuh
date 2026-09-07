import { describe, expect, it, vi } from "vitest";

// useShopeeFreshness.ts imports Server Actions that transitively pull in
// @/lib/supabase-admin (throws without real env vars) — same reasoning as
// useShopeeQueue.test.ts. This file only exercises describeRecheckOutcome,
// the one pure function here.
vi.mock("@/lib/admin/shopee/recheck-actions", () => ({
  loadShopeeDealFreshnessAction: vi.fn(),
  recheckShopeeDealAction: vi.fn(),
  recheckShopeeDealWithCapturedFactsAction: vi.fn(),
}));

import { describeRecheckOutcome } from "./useShopeeFreshness";

describe("describeRecheckOutcome", () => {
  it("U: unchanged -> reports freshness updated, no analysis rerun implied", () => {
    expect(describeRecheckOutcome({ status: "result", outcome: { outcome: "UNCHANGED" } })).toBe(
      "No change — freshness updated."
    );
  });

  it("reports an error message when the action itself failed", () => {
    expect(describeRecheckOutcome({ status: "error", message: "Network error." })).toBe("Network error.");
  });

  it("reports unresolved when fresh facts could not be obtained", () => {
    const result = describeRecheckOutcome({
      status: "result",
      outcome: { outcome: "UNRESOLVED", resolved: { status: "RESOLUTION_FAILED", reason: "timeout" } },
    });

    expect(result).toMatch(/could not verify/i);
  });

  it("Y: still qualifies (STRONG_DEAL) -> reports remains active", () => {
    const result = describeRecheckOutcome({
      status: "result",
      outcome: { outcome: "REANALYZED", result: { status: "STRONG_DEAL", score: 88 } },
    } as never);

    expect(result).toMatch(/remains active/i);
  });

  it("X/W: no longer qualifies -> reports expired", () => {
    const result = describeRecheckOutcome({
      status: "result",
      outcome: { outcome: "REANALYZED", result: { status: "NOT_A_DEAL", reason: "UNAVAILABLE" } },
    } as never);

    expect(result).toMatch(/expired/i);
  });
});
