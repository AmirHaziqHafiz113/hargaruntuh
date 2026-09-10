import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

/**
 * R/S (Admin IA cleanup, section 5C): tab routing + "reuse existing
 * analytics queries/data where possible — do not create five separate
 * expensive versions of the same DB query." Structural source check (same
 * technique already established elsewhere in this repo for Server
 * Component pages with no render infrastructure).
 */
function readAnalyticsPageSource(): string {
  return readFileSync(join(__dirname, "page.tsx"), "utf8");
}

describe("Admin Analytics (/admin/analytics) — tabbed organization (Admin IA cleanup, section 5C)", () => {
  it("S: getAdminAnalyticsPageData is called exactly ONCE per request — every tab reuses the same fetched `data`, never a per-tab query", () => {
    const source = readAnalyticsPageSource();
    const callCount = (source.match(/getAdminAnalyticsPageData\(/g) ?? []).length;

    expect(callCount).toBe(1);
  });

  it("R: reads ?tab= via parseAdminAnalyticsTab, the same searchParams convention every other filter on this page already uses", () => {
    const source = readAnalyticsPageSource();

    expect(source).toMatch(/parseAdminAnalyticsTab\(rawSearchParams\)/);
  });

  it("R: renders AdminAnalyticsTabs for linkable, back/forward-safe navigation", () => {
    const source = readAnalyticsPageSource();

    expect(source).toMatch(/<AdminAnalyticsTabs\b/);
  });

  it("S: every original section component is still rendered somewhere — none were dropped, only reorganized under a tab", () => {
    const source = readAnalyticsPageSource();

    for (const component of [
      "AdminAnalyticsFilterBar",
      "AdminAnalyticsTrendChart",
      "AdminAnalyticsDailySeriesTable",
      "AdminAnalyticsBreakdownList",
      "AdminAnalyticsSocialCampaignsSection",
      "AdminAnalyticsProductsSection",
      "AdminAnalyticsDealsSection",
      "AdminAnalyticsRecentClicksSection",
    ]) {
      expect(source).toMatch(new RegExp(`<${component}\\b`));
    }
  });

  it("S: each tab's content is gated on activeTab, not always-rendered — Products/Deals/Sources/Campaigns sections only render for their own tab", () => {
    const source = readAnalyticsPageSource();

    expect(source).toMatch(/activeTab === "products" \? \(/);
    expect(source).toMatch(/activeTab === "deals" \? \(/);
    expect(source).toMatch(/activeTab === "sources" \? \(/);
    expect(source).toMatch(/activeTab === "campaigns" \? \(/);
  });
});
