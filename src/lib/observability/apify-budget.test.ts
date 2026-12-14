import { describe, expect, it, vi } from "vitest";

import {
  apifyRowCostUsd,
  checkApifyBudget,
  DEFAULT_APIFY_ESTIMATED_RUN_COST_USD,
  DEFAULT_APIFY_MONTHLY_BUDGET_USD,
  loadApifyBudgetConfig,
  startOfUtcMonthIso,
  sumApifySpend,
  type LoadApifyUsageRows,
} from "./apify-budget";
import type { ApifyUsageRow } from "./usage-events";

const NOW = new Date("2026-10-15T12:00:00.000Z");

function row(metadata: Record<string, unknown> | null, overrides: Partial<ApifyUsageRow> = {}): ApifyUsageRow {
  return { status: "ok", event_count: 1, occurred_at: "2026-10-02T00:00:00.000Z", metadata, ...overrides };
}

function loaderOf(rows: ApifyUsageRow[]): LoadApifyUsageRows {
  return async () => ({ status: "ok", value: rows });
}

const CONFIG = { monthlyBudgetUsd: 4.5, estimatedRunCostUsd: 0.15 };

describe("loadApifyBudgetConfig", () => {
  it("defaults to $4.50 / $0.15 when unset or blank", () => {
    expect(loadApifyBudgetConfig({})).toEqual({ monthlyBudgetUsd: DEFAULT_APIFY_MONTHLY_BUDGET_USD, estimatedRunCostUsd: DEFAULT_APIFY_ESTIMATED_RUN_COST_USD });
    expect(DEFAULT_APIFY_MONTHLY_BUDGET_USD).toBe(4.5);
    expect(loadApifyBudgetConfig({ APIFY_MONTHLY_BUDGET_USD: " " })?.monthlyBudgetUsd).toBe(4.5);
  });

  it("reads overrides, and allows a budget of 0 (manual kill switch)", () => {
    expect(loadApifyBudgetConfig({ APIFY_MONTHLY_BUDGET_USD: "2", APIFY_ESTIMATED_RUN_COST_USD: "0.2" })).toEqual({ monthlyBudgetUsd: 2, estimatedRunCostUsd: 0.2 });
    expect(loadApifyBudgetConfig({ APIFY_MONTHLY_BUDGET_USD: "0" })?.monthlyBudgetUsd).toBe(0);
  });

  it.each([
    { APIFY_MONTHLY_BUDGET_USD: "abc" },
    { APIFY_MONTHLY_BUDGET_USD: "-1" },
    { APIFY_ESTIMATED_RUN_COST_USD: "0" },
    { APIFY_ESTIMATED_RUN_COST_USD: "free" },
    { APIFY_ESTIMATED_RUN_COST_USD: "-0.1" },
  ])("returns null (caller fails closed) for a set-but-unusable value %o", (env) => {
    expect(loadApifyBudgetConfig(env)).toBeNull();
  });
});

describe("month boundary", () => {
  it("starts at the first instant of the current UTC month", () => {
    expect(startOfUtcMonthIso(NOW)).toBe("2026-10-01T00:00:00.000Z");
    expect(startOfUtcMonthIso(new Date("2026-12-31T23:59:59.000Z"))).toBe("2026-12-01T00:00:00.000Z");
  });

  it("asks the loader only for rows since that boundary", async () => {
    const loadRows = vi.fn(loaderOf([]));

    await checkApifyBudget({ now: NOW, config: CONFIG, loadRows });

    expect(loadRows).toHaveBeenCalledTimes(1);
    expect(loadRows).toHaveBeenCalledWith("2026-10-01T00:00:00.000Z");
  });
});

describe("row cost attribution", () => {
  it("prefers actualCostUsd over estimatedCostUsd when both exist", () => {
    expect(apifyRowCostUsd(row({ actualCostUsd: 0.04, estimatedCostUsd: 0.15 }), 0.15)).toBe(0.04);
  });

  it("uses estimatedCostUsd when actual is null/absent", () => {
    expect(apifyRowCostUsd(row({ actualCostUsd: null, estimatedCostUsd: 0.12 }), 0.15)).toBe(0.12);
    expect(apifyRowCostUsd(row({ estimatedCostUsd: 0.12 }), 0.15)).toBe(0.12);
  });

  it("counts a known-not-charged call as $0", () => {
    expect(apifyRowCostUsd(row({ costBasis: "not_charged", estimatedCostUsd: 0.15 }), 0.15)).toBe(0);
  });

  it("never treats an unknown cost as $0: falls back to the configured estimate (per event)", () => {
    expect(apifyRowCostUsd(row(null), 0.15)).toBe(0.15);
    expect(apifyRowCostUsd(row({ actualCostUsd: "oops", estimatedCostUsd: Number.NaN }, { event_count: 2 }), 0.15)).toBeCloseTo(0.3);
    expect(apifyRowCostUsd(row({ actualCostUsd: -1 }), 0.15)).toBe(0.15);
  });
});

describe("month-to-date spend", () => {
  it("sums mixed rows correctly without floating-point drift", () => {
    const rows = [row({ estimatedCostUsd: 0.1 }), row({ estimatedCostUsd: 0.2 }), row({ actualCostUsd: 0.05, estimatedCostUsd: 0.15 }), row({ costBasis: "not_charged" }), row(null)];

    expect(sumApifySpend(rows, 0.15)).toEqual({ spentUsd: 0.5, calls: 5 });
  });
});

describe("checkApifyBudget — the monthly guard", () => {
  it("allows a safe call: spent $4.20 + projected $0.15 <= $4.50", async () => {
    const decision = await checkApifyBudget({ now: NOW, config: CONFIG, loadRows: loaderOf([row({ estimatedCostUsd: 4.2 })]) });

    expect(decision).toMatchObject({ allowed: true, spentUsd: 4.2, projectedUsd: 0.15, budgetUsd: 4.5, remainingUsd: 0.3, calls: 1 });
  });

  it("blocks a call that would exceed the budget: spent $4.40 + projected $0.15 > $4.50", async () => {
    const decision = await checkApifyBudget({ now: NOW, config: CONFIG, loadRows: loaderOf([row({ estimatedCostUsd: 4.4 })]) });

    expect(decision).toMatchObject({ allowed: false, reason: "apify_monthly_budget_exceeded", spentUsd: 4.4, remainingUsd: 0.1 });
  });

  it("exact boundary: spent + projected == budget is allowed; one micro-dollar over is blocked", async () => {
    expect((await checkApifyBudget({ now: NOW, config: CONFIG, loadRows: loaderOf([row({ estimatedCostUsd: 4.35 })]) })).allowed).toBe(true);
    expect((await checkApifyBudget({ now: NOW, config: CONFIG, loadRows: loaderOf([row({ estimatedCostUsd: 4.350001 })]) })).allowed).toBe(false);
  });

  it("an empty ledger is allowed and shows the whole budget remaining; a zero budget blocks everything", async () => {
    expect(await checkApifyBudget({ now: NOW, config: CONFIG, loadRows: loaderOf([]) })).toMatchObject({ allowed: true, spentUsd: 0, remainingUsd: 4.5, calls: 0 });
    expect(await checkApifyBudget({ now: NOW, config: { monthlyBudgetUsd: 0, estimatedRunCostUsd: 0.15 }, loadRows: loaderOf([]) })).toMatchObject({ allowed: false, reason: "apify_monthly_budget_exceeded" });
  });

  it("fails closed when the ledger is unavailable, errored, malformed, or the loader throws", async () => {
    const expected = { allowed: false, reason: "apify_budget_check_unavailable" };

    expect(await checkApifyBudget({ now: NOW, config: CONFIG, loadRows: async () => ({ status: "unavailable" }) })).toEqual(expected);
    expect(await checkApifyBudget({ now: NOW, config: CONFIG, loadRows: async () => ({ status: "error" }) })).toEqual(expected);
    expect(await checkApifyBudget({ now: NOW, config: CONFIG, loadRows: (async () => ({ status: "ok", value: null })) as unknown as LoadApifyUsageRows })).toEqual(expected);
    expect(
      await checkApifyBudget({
        now: NOW,
        config: CONFIG,
        loadRows: async () => {
          throw new Error("db down");
        },
      })
    ).toEqual(expected);
  });

  it("fails closed, without even reading the ledger, when the configuration is invalid", async () => {
    const loadRows = vi.fn(loaderOf([]));

    expect(await checkApifyBudget({ now: NOW, config: null, loadRows })).toEqual({ allowed: false, reason: "apify_budget_check_unavailable" });
    expect(loadRows).not.toHaveBeenCalled();
  });
});
