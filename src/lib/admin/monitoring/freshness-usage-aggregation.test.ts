import { describe, expect, it, vi } from "vitest";

// freshness-queries.ts imports @/lib/supabase-admin statically (it has
// several genuinely DB-backed exports) — mocked here even though the three
// functions under test are pure, so importing this module never throws in
// an environment with no Supabase env vars configured.
vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: { from: vi.fn() } }));

import { aggregatePeriod, buildDailySeries, buildDeepSeekBreakdown } from "./freshness-queries";
import type { UsageEventRow } from "@/lib/observability/usage-events";

function row(overrides: Partial<UsageEventRow>): UsageEventRow {
  return {
    service: "deepseek",
    operation: "deal_verifier",
    status: "ok",
    input_units: 1000,
    output_units: 500,
    occurred_at: "2026-09-08T10:00:00.000Z",
    event_count: 1,
    ...overrides,
  };
}

describe("aggregatePeriod (task M: Today/7d/30d ranges correct)", () => {
  it("counts only rows within the window and computes cost from real usage", () => {
    const rows: UsageEventRow[] = [
      row({ service: "deepseek", occurred_at: "2026-09-08T10:00:00.000Z", input_units: 1_000_000, output_units: 0 }),
      row({ service: "tavily", operation: "market_discovery", occurred_at: "2026-09-08T09:00:00.000Z", input_units: null, output_units: null }),
      // Outside the window — must not be counted.
      row({ service: "deepseek", occurred_at: "2026-09-01T00:00:00.000Z" }),
    ];

    const sinceMs = new Date("2026-09-08T00:00:00.000Z").getTime();
    const totals = aggregatePeriod(rows, sinceMs, 7, 3);

    expect(totals.deepseekCalls).toEqual({ status: "ok", value: 1 });
    expect(totals.tavilySearches).toEqual({ status: "ok", value: 1 });
    expect(totals.retailerTargetsChecked).toEqual({ status: "ok", value: 7 });
    expect(totals.listingsObserved).toEqual({ status: "ok", value: 3 });
    expect(totals.estimatedCostUsd.status).toBe("ok");
  });

  it("A/B: retailerFetches counts actual retailer_fetch usage events — a target fetched 5 times in the window is 5, not 1", () => {
    const rows: UsageEventRow[] = [
      row({ service: "retailer_fetch", operation: "watch_page", occurred_at: "2026-09-08T01:00:00.000Z" }),
      row({ service: "retailer_fetch", operation: "watch_page", occurred_at: "2026-09-08T02:00:00.000Z" }),
      row({ service: "retailer_fetch", operation: "watch_page", occurred_at: "2026-09-08T03:00:00.000Z" }),
      row({ service: "retailer_fetch", operation: "watch_page", occurred_at: "2026-09-08T04:00:00.000Z" }),
      row({ service: "retailer_fetch", operation: "watch_page", occurred_at: "2026-09-08T05:00:00.000Z" }),
    ];

    const totals = aggregatePeriod(rows, new Date("2026-09-08T00:00:00.000Z").getTime(), 1, 1);

    expect(totals.retailerFetches).toEqual({ status: "ok", value: 5 });
  });

  it("L: retailerTargetsChecked/listingsObserved are 'error' (never fabricated) when the caller passed null (unavailable)", () => {
    const totals = aggregatePeriod([], Date.now(), null, null);

    expect(totals.retailerTargetsChecked).toEqual({ status: "error" });
    expect(totals.listingsObserved).toEqual({ status: "error" });
  });

  it("J/K/L: sums event_count, never COUNT(rows) — a single batched retailer_fetch row with event_count=37 must contribute 37, not 1", () => {
    const rows: UsageEventRow[] = [
      row({ service: "retailer_fetch", operation: "product_detail", status: "success", event_count: 37 }),
      row({ service: "retailer_fetch", operation: "watch_page", status: "success", event_count: 40 }),
    ];

    const totals = aggregatePeriod(rows, new Date("2026-09-08T00:00:00.000Z").getTime(), 0, 0);

    expect(totals.retailerFetches).toEqual({ status: "ok", value: 77 });
  });

  it("E/F: the task's exact 100-fetch scenario — 5 batched rows sum to 100, never 5", () => {
    const rows: UsageEventRow[] = [
      row({ service: "retailer_fetch", operation: "watch_page", status: "success", event_count: 40 }),
      row({ service: "retailer_fetch", operation: "product_detail", status: "success", event_count: 30 }),
      row({ service: "retailer_fetch", operation: "discovery", status: "success", event_count: 10 }),
      row({ service: "retailer_fetch", operation: "product_detail", status: "failure", event_count: 10 }),
      row({ service: "retailer_fetch", operation: "market_benchmark", status: "success", event_count: 10 }),
    ];

    const totals = aggregatePeriod(rows, new Date("2026-09-08T00:00:00.000Z").getTime(), 0, 0);

    expect(totals.retailerFetches).toEqual({ status: "ok", value: 100 });
  });

  it("M/N: a DeepSeek/Tavily row with the default event_count=1 still counts correctly", () => {
    const rows: UsageEventRow[] = [row({ service: "deepseek" }), row({ service: "tavily", operation: "market_discovery" })];

    const totals = aggregatePeriod(rows, new Date("2026-09-08T00:00:00.000Z").getTime(), 0, 0);

    expect(totals.deepseekCalls).toEqual({ status: "ok", value: 1 });
    expect(totals.tavilySearches).toEqual({ status: "ok", value: 1 });
  });
});

describe("buildDeepSeekBreakdown (task J: usage breakdown by operation correct)", () => {
  it("groups by operation, sums tokens, sorts most-called first", () => {
    const rows: UsageEventRow[] = [
      row({ operation: "deal_verifier", input_units: 100, output_units: 50 }),
      row({ operation: "deal_verifier", input_units: 200, output_units: 100 }),
      row({ operation: "product_identity", input_units: 10, output_units: 5 }),
      row({ service: "tavily", operation: "market_discovery" }),
    ];

    const breakdown = buildDeepSeekBreakdown(rows);

    expect(breakdown).toHaveLength(2);
    expect(breakdown[0]).toMatchObject({ operation: "deal_verifier", calls: 2, inputTokens: 300, outputTokens: 150 });
    expect(breakdown[1]).toMatchObject({ operation: "product_identity", calls: 1 });
  });

  it("never includes a Tavily row in the DeepSeek breakdown", () => {
    const rows: UsageEventRow[] = [row({ service: "tavily", operation: "market_discovery" })];

    expect(buildDeepSeekBreakdown(rows)).toEqual([]);
  });

  it("sums event_count for a batched row, consistent with retailer_fetch batching elsewhere", () => {
    const rows: UsageEventRow[] = [row({ operation: "deal_verifier", input_units: 100, output_units: 50, event_count: 3 })];

    const breakdown = buildDeepSeekBreakdown(rows);

    expect(breakdown[0]).toMatchObject({ calls: 3, inputTokens: 300, outputTokens: 150 });
  });
});

describe("buildDailySeries", () => {
  it("gap-fills every day in the 30-day window with real zeros, never a missing day", () => {
    const now = new Date("2026-09-08T12:00:00.000Z");
    const rows: UsageEventRow[] = [row({ occurred_at: "2026-09-08T01:00:00.000Z" })];

    const series = buildDailySeries(rows, now);

    expect(series).toHaveLength(30);
    expect(series[series.length - 1]).toEqual({ date: "2026-09-08", deepseekCalls: 1, tavilyCalls: 0, retailerFetches: 0 });
    expect(series[0].deepseekCalls).toBe(0);
  });
});
