import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

/**
 * Q (Admin IA cleanup, section 5B): "Dashboard no longer renders full
 * import-history table." Structural source check — no .tsx render
 * infrastructure exists in this repo for a Server Component page (same
 * technique already established elsewhere, e.g. SiteHeader.test.ts).
 */
function readDashboardPageSource(): string {
  return readFileSync(join(__dirname, "page.tsx"), "utf8");
}

describe("Admin Dashboard (/admin) — compact executive overview (Admin IA cleanup, section 5B)", () => {
  it("Q: never renders the old full-history table components (RecentImportRunsTable / RecentDealActivityTable)", () => {
    const source = readDashboardPageSource();

    expect(source).not.toMatch(/RecentImportRunsTable/);
    expect(source).not.toMatch(/RecentDealActivityTable/);
  });

  it("Q: renders the compact merged Recent Activity feed instead", () => {
    const source = readDashboardPageSource();

    expect(source).toMatch(/RecentActivityFeed/);
    expect(source).toMatch(/buildRecentActivityFeed/);
  });

  it("renders the Attention Required panel, conditionally (only non-empty when something needs attention — see AttentionRequiredPanel's own null-on-empty guard)", () => {
    const source = readDashboardPageSource();

    expect(source).toMatch(/AttentionRequiredPanel/);
    expect(source).toMatch(/deriveAttentionItems/);
  });

  it("renders the top KPI row with exactly the 5 named metrics: Active Deals, Active Products, Active Sources, Clicks Today, Clicks Last 7 Days", () => {
    const source = readDashboardPageSource();

    expect(source).toMatch(/label:\s*"Active Deals"/);
    expect(source).toMatch(/label:\s*"Active Products"/);
    expect(source).toMatch(/label:\s*"Active Sources"/);
    expect(source).toMatch(/label:\s*"Clicks Today"/);
    expect(source).toMatch(/label:\s*"Clicks Last 7 Days"/);
  });

  it("links out to the full-detail pages instead of duplicating their tables inline", () => {
    const source = readDashboardPageSource();

    expect(source).toMatch(/\/admin\/imports/);
    expect(source).toMatch(/\/admin\/operations/);
    expect(source).toMatch(/\/admin\/analytics/);
    expect(source).toMatch(/\/admin\/deals/);
  });

  it("renders the SystemStatusPanel (system health: ingestion, deal engine, click tracking, scheduler/watcher)", () => {
    const source = readDashboardPageSource();

    expect(source).toMatch(/SystemStatusPanel/);
  });
});
