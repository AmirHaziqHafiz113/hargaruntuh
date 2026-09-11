import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

/**
 * Structural source check (same technique already established elsewhere in
 * this repo for Server Component pages with no render infrastructure).
 * Covers the Admin Analytics redesign's own invariants (task section 16/17):
 * exactly one shared data fetch, URL-based tab state, and every tab's
 * content gated on `activeTab`.
 */
function readAnalyticsPageSource(): string {
  return readFileSync(join(__dirname, "page.tsx"), "utf8");
}

describe("Admin Analytics (/admin/analytics) — visual redesign, decision-oriented layout", () => {
  it("T: getAdminAnalyticsPageData is called exactly ONCE per request — every tab and every chart reuses the same fetched `data`, never a per-tab or per-chart query", () => {
    const source = readAnalyticsPageSource();
    const callCount = (source.match(/getAdminAnalyticsPageData\(/g) ?? []).length;

    expect(callCount).toBe(1);
  });

  it("T: reads ?tab= via parseAdminAnalyticsTab and renders AdminAnalyticsTabs for linkable, back/forward-safe navigation", () => {
    const source = readAnalyticsPageSource();

    expect(source).toMatch(/parseAdminAnalyticsTab\(rawSearchParams\)/);
    expect(source).toMatch(/<AdminAnalyticsTabs\b/);
  });

  it("every original detailed section is still rendered — Products/Deals/Sources/Campaigns tables and the Recent Clicks/Social Campaigns sections were reorganized, not dropped", () => {
    const source = readAnalyticsPageSource();

    for (const component of [
      "AdminAnalyticsProductsSection",
      "AdminAnalyticsDealsSection",
      "AdminAnalyticsRecentClicksSection",
      "AdminAnalyticsSocialCampaignsSection",
      "AdminAnalyticsBreakdownList",
    ]) {
      expect(source).toMatch(new RegExp(`<${component}\\b`));
    }
  });

  it("new chart primitives are used for the Overview's primary visualizations, not only tables (task section 1)", () => {
    const source = readAnalyticsPageSource();

    for (const component of ["AdminLineChart", "AdminDonutChart", "AdminBarChart", "AdminChartCard"]) {
      expect(source).toMatch(new RegExp(`<${component}\\b`));
    }
  });

  it("each tab's content is gated on activeTab, not always-rendered", () => {
    const source = readAnalyticsPageSource();

    expect(source).toMatch(/activeTab === "products" \? \(/);
    expect(source).toMatch(/activeTab === "deals" \? \(/);
    expect(source).toMatch(/activeTab === "sources" \? \(/);
    expect(source).toMatch(/activeTab === "campaigns" \? \(/);
  });

  it("date-range consistency (task section 17): the Overview/Sources line chart and every breakdown-derived chart are built from the SAME `data` object returned by the one shared fetch, never a second range-scoped query", () => {
    const source = readAnalyticsPageSource();

    // No second call to any per-range Supabase query helper inside page.tsx
    // itself — every chart DTO is derived via the pure chart-dtos.ts
    // transforms over fields already present on `data`.
    expect(source).not.toMatch(/supabaseAdmin/);
  });
});
