import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: { from: vi.fn() } }));

import { buildRecentActivityFeed, deriveAttentionItems } from "./dashboard";
import type { ImportMetrics, RecentDealActivityResult, RecentImportRunsResult, SystemStatus } from "./types";

function systemStatus(overrides: Partial<SystemStatus> = {}): SystemStatus {
  return { ingestion: "healthy", deals: "active", clickTracking: "operational", scheduler: "healthy", ...overrides };
}

function importMetrics(overrides: Partial<ImportMetrics> = {}): ImportMetrics {
  return {
    activeSources: { status: "ok", value: 3 },
    runsLast24h: { status: "ok", value: 5 },
    failedRunsLast24h: { status: "ok", value: 0 },
    errorsLast24h: { status: "ok", value: 0 },
    scheduledSourcesEnabled: { status: "ok", value: 2 },
    sourcesOverdue: { status: "ok", value: 0 },
    ...overrides,
  };
}

describe("deriveAttentionItems (Admin IA cleanup, section 5B)", () => {
  it("empty when nothing needs attention", () => {
    expect(deriveAttentionItems(systemStatus(), importMetrics())).toEqual([]);
  });

  it("reports a failed-imports-24h item when failedRunsLast24h > 0", () => {
    const items = deriveAttentionItems(systemStatus(), importMetrics({ failedRunsLast24h: { status: "ok", value: 2 } }));

    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ id: "failed-imports-24h", href: "/admin/imports" });
    expect(items[0].label).toContain("2 failed imports");
  });

  it("singular wording for exactly 1 failed import", () => {
    const items = deriveAttentionItems(systemStatus(), importMetrics({ failedRunsLast24h: { status: "ok", value: 1 } }));

    expect(items[0].label).toBe("1 failed import in the last 24 hours");
  });

  it("falls back to a 'latest import failed' item when ingestion needs attention but nothing failed in the last 24h (a stale failure)", () => {
    const items = deriveAttentionItems(
      systemStatus({ ingestion: "needs-attention" }),
      importMetrics({ failedRunsLast24h: { status: "ok", value: 0 } })
    );

    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ id: "latest-import-failed", href: "/admin/imports" });
  });

  it("never double-reports the same failure as both a 24h count AND 'latest import failed'", () => {
    const items = deriveAttentionItems(
      systemStatus({ ingestion: "needs-attention" }),
      importMetrics({ failedRunsLast24h: { status: "ok", value: 1 } })
    );

    expect(items).toHaveLength(1);
    expect(items[0].id).toBe("failed-imports-24h");
  });

  it("reports an overdue-sources item when sourcesOverdue > 0", () => {
    const items = deriveAttentionItems(systemStatus(), importMetrics({ sourcesOverdue: { status: "ok", value: 3 } }));

    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ id: "sources-overdue", href: "/admin/sources" });
    expect(items[0].label).toContain("3 sources overdue");
  });

  it("reports MULTIPLE items at once when multiple things need attention", () => {
    const items = deriveAttentionItems(
      systemStatus(),
      importMetrics({ failedRunsLast24h: { status: "ok", value: 1 }, sourcesOverdue: { status: "ok", value: 2 } })
    );

    expect(items.map((item) => item.id)).toEqual(["failed-imports-24h", "sources-overdue"]);
  });

  it("a failed/errored metric query itself never fabricates an attention item (status: 'error' treated as 0, not a false positive)", () => {
    const items = deriveAttentionItems(
      systemStatus(),
      importMetrics({ failedRunsLast24h: { status: "error" }, sourcesOverdue: { status: "error" } })
    );

    expect(items).toEqual([]);
  });
});

describe("buildRecentActivityFeed (Admin IA cleanup, section 5B, letter Q)", () => {
  const okImports: RecentImportRunsResult = {
    status: "ok",
    runs: [
      {
        id: "run-1",
        sourceName: "Shopee MY",
        status: "succeeded",
        startedAt: "2026-09-10T10:00:00.000Z",
        completedAt: "2026-09-10T10:05:00.000Z",
        itemsReceived: 10,
        itemsProcessed: 10,
        itemsCreated: 2,
        itemsUpdated: 8,
        itemsRejected: 0,
        errorCount: 0,
      },
      {
        id: "run-2",
        sourceName: "Lazada",
        status: "failed",
        startedAt: "2026-09-09T10:00:00.000Z",
        completedAt: null,
        itemsReceived: 0,
        itemsProcessed: 0,
        itemsCreated: 0,
        itemsUpdated: 0,
        itemsRejected: 0,
        errorCount: 1,
      },
    ],
  };

  const okDeals: RecentDealActivityResult = {
    status: "ok",
    deals: [
      {
        dealId: "deal-1",
        listingTitle: "Razer Headset",
        marketplaceName: "Shopee",
        currentPrice: 100,
        referencePrice: 150,
        discountPercent: 33,
        score: 80,
        status: "active",
        detectedAt: "2026-09-10T12:00:00.000Z",
        productSlug: "razer-headset",
      },
      {
        dealId: "deal-2",
        listingTitle: "Old Deal",
        marketplaceName: "Lazada",
        currentPrice: 50,
        referencePrice: null,
        discountPercent: null,
        score: 40,
        status: "expired",
        detectedAt: "2026-09-08T08:00:00.000Z",
        productSlug: null,
      },
    ],
  };

  it("Q: merges import + deal events into ONE chronologically sorted list, newest first", () => {
    const feed = buildRecentActivityFeed(okImports, okDeals);

    expect(feed.map((event) => event.id)).toEqual([
      "deal-deal-1", // 2026-09-10T12:00
      "import-run-1", // 2026-09-10T10:00
      "import-run-2", // 2026-09-09T10:00
      "deal-deal-2", // 2026-09-08T08:00
    ]);
  });

  it("Q: caps at the given limit (default 5) — never dumps the full history", () => {
    const feed = buildRecentActivityFeed(okImports, okDeals, 2);

    expect(feed).toHaveLength(2);
    expect(feed.map((event) => event.id)).toEqual(["deal-deal-1", "import-run-1"]);
  });

  it("a deal event without a product slug has a null href (never a broken /products/undefined link)", () => {
    const feed = buildRecentActivityFeed({ status: "ok", runs: [] }, okDeals);
    const oldDealEvent = feed.find((event) => event.id === "deal-deal-2");

    expect(oldDealEvent?.href).toBeNull();
  });

  it("an import event always links to /admin/imports", () => {
    const feed = buildRecentActivityFeed(okImports, { status: "ok", deals: [] });

    expect(feed.every((event) => event.href === "/admin/imports")).toBe(true);
  });

  it("degrades gracefully when one side errored — still returns the other side's events, never throws", () => {
    const feed = buildRecentActivityFeed({ status: "error" }, okDeals);

    expect(feed.every((event) => event.kind === "deal")).toBe(true);
    expect(feed).toHaveLength(2);
  });

  it("returns an empty list when both sides errored", () => {
    expect(buildRecentActivityFeed({ status: "error" }, { status: "error" })).toEqual([]);
  });
});
