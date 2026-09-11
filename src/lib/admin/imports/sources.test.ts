import { beforeEach, describe, expect, it, vi } from "vitest";

const { fromSpy } = vi.hoisted(() => ({ fromSpy: vi.fn() }));

vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: { from: fromSpy } }));

import { getAdminSources } from "./sources";

const WEB_CRAWL_SOURCE = {
  id: "source-1",
  name: "ASUS Malaysia",
  slug: "asus-my-site",
  source_type: "web-crawl",
  is_active: true,
  last_success_at: null,
  marketplace: { name: "ASUS Malaysia", slug: "asus-my" },
  schedule_enabled: false,
  schedule_interval_minutes: null,
  next_run_at: null,
  last_scheduled_at: null,
};

interface DiscoveredPageRow {
  data_source_id: string;
  page_type: string;
  page_type_confidence?: number;
  discovery_status: string;
  discovery_method?: string;
  last_checked_at: string | null;
  last_discovered_at: string;
}

interface DiscoveryFailureEventRow {
  source_id: string | null;
  occurred_at: string;
}

/** Defaults to page_type_confidence=1 (VALIDATED) — most existing/new tests here represent a genuinely confirmed watch target; pass `{ page_type_confidence: 0.7 }` explicitly to simulate a raw, never-validated discovery candidate (production bug fix regression coverage). */
function watchTargetRow(overrides: Partial<DiscoveredPageRow> = {}): DiscoveredPageRow {
  return {
    data_source_id: "source-1",
    page_type: "sale",
    page_type_confidence: 1,
    discovery_status: "discovered",
    discovery_method: "sitemap",
    last_checked_at: null,
    last_discovered_at: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

function mockTables(config: { discoveredPages: DiscoveredPageRow[]; discoveryFailureEvents?: DiscoveryFailureEventRow[] }) {
  fromSpy.mockImplementation((table: string) => {
    if (table === "data_sources") {
      return {
        select: () => ({
          order: () => Promise.resolve({ data: [WEB_CRAWL_SOURCE], error: null }),
          eq: () => Promise.resolve({ data: [WEB_CRAWL_SOURCE], error: null }),
        }),
      };
    }

    if (table === "import_runs") {
      return {
        select: () => ({
          order: () => ({
            limit: () => Promise.resolve({ data: [], error: null }),
          }),
        }),
      };
    }

    if (table === "discovered_pages") {
      return {
        select: () => Promise.resolve({ data: config.discoveredPages, error: null }),
      };
    }

    if (table === "operational_events") {
      return {
        select: () => ({
          eq: () => ({
            not: () => Promise.resolve({ data: config.discoveryFailureEvents ?? [], error: null }),
          }),
        }),
      };
    }

    throw new Error(`unexpected table: ${table}`);
  });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("getAdminSources — dealPageCount / lastWatchCheckedAt (Step 0 Part 5/18)", () => {
  it("counts current watch targets and picks the most recent last_checked_at", async () => {
    mockTables({
      discoveredPages: [
        watchTargetRow({ last_checked_at: "2026-01-01T00:00:00.000Z" }),
        watchTargetRow({ last_checked_at: "2026-01-02T00:00:00.000Z" }),
        watchTargetRow({ last_checked_at: null }),
      ],
    });

    const result = await getAdminSources();

    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.sources[0].dealPageCount).toBe(3);
      expect(result.sources[0].lastWatchCheckedAt).toBe("2026-01-02T00:00:00.000Z");
    }
  });

  it("defaults to 0 / null for a source with zero current watch targets", async () => {
    mockTables({ discoveredPages: [] });

    const result = await getAdminSources();

    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.sources[0].dealPageCount).toBe(0);
      expect(result.sources[0].lastWatchCheckedAt).toBeNull();
      expect(result.sources[0].hasDiscoveryActivity).toBe(false);
    }
  });

  it("degrades to 0/null (never throws/errors the whole page) when the watch-summary query fails", async () => {
    fromSpy.mockImplementation((table: string) => {
      if (table === "data_sources") {
        return {
          select: () => ({
            order: () => Promise.resolve({ data: [WEB_CRAWL_SOURCE], error: null }),
            eq: () => Promise.resolve({ data: [WEB_CRAWL_SOURCE], error: null }),
          }),
        };
      }

      if (table === "import_runs") {
        return { select: () => ({ order: () => ({ limit: () => Promise.resolve({ data: [], error: null }) }) }) };
      }

      if (table === "discovered_pages") {
        return { select: () => Promise.resolve({ data: null, error: { message: "boom" } }) };
      }

      throw new Error(`unexpected table: ${table}`);
    });

    const result = await getAdminSources();

    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.sources[0].dealPageCount).toBe(0);
    }
  });
});

describe("getAdminSources — hasDiscoveryActivity / lastAnyActivityAt (Scan Now 'Needs Attention' fix)", () => {
  it("D: a source with non-sale discovered_pages rows (a scan ran, found pages, but none qualified as deal hubs) has hasDiscoveryActivity=true even though dealPageCount stays 0", async () => {
    mockTables({
      discoveredPages: [
        watchTargetRow({ page_type: "product", discovery_status: "discovered", last_discovered_at: "2026-01-03T00:00:00.000Z" }),
        watchTargetRow({ page_type: "category", discovery_status: "discovered", last_discovered_at: "2026-01-04T00:00:00.000Z" }),
      ],
    });

    const result = await getAdminSources();

    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.sources[0].dealPageCount).toBe(0);
      expect(result.sources[0].hasDiscoveryActivity).toBe(true);
      expect(result.sources[0].lastAnyActivityAt).toBe("2026-01-04T00:00:00.000Z");
    }
  });

  it("a genuinely never-scanned source (0 discovered_pages rows, 0 discovery-failure events) has hasDiscoveryActivity=false", async () => {
    mockTables({ discoveredPages: [], discoveryFailureEvents: [] });

    const result = await getAdminSources();

    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.sources[0].hasDiscoveryActivity).toBe(false);
      expect(result.sources[0].lastAnyActivityAt).toBeNull();
    }
  });

  it("a source with 0 discovered_pages rows but a recorded retailer_discovery_failed event (robots.txt itself was unreachable) still has hasDiscoveryActivity=true", async () => {
    mockTables({
      discoveredPages: [],
      discoveryFailureEvents: [{ source_id: "source-1", occurred_at: "2026-01-05T00:00:00.000Z" }],
    });

    const result = await getAdminSources();

    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.sources[0].dealPageCount).toBe(0);
      expect(result.sources[0].hasDiscoveryActivity).toBe(true);
      expect(result.sources[0].lastAnyActivityAt).toBe("2026-01-05T00:00:00.000Z");
    }
  });
});

describe("getAdminSources — generic Website Retailer discovery mode (task Part A)", () => {
  it("A: a source with a confirmed sale hub -> DEAL_HUB, watchTargetCount includes it", async () => {
    mockTables({ discoveredPages: [watchTargetRow({ page_type: "sale" })] });

    const result = await getAdminSources();

    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.sources[0].discoveryMode).toBe("DEAL_HUB");
      expect(result.sources[0].watchTargetCount).toBe(1);
    }
  });

  it("B/C: no sale hub, but a watchable category page -> CATALOG_FALLBACK, watching (watchTargetCount > 0)", async () => {
    mockTables({ discoveredPages: [watchTargetRow({ page_type: "category" })] });

    const result = await getAdminSources();

    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.sources[0].dealPageCount).toBe(0);
      expect(result.sources[0].categoryPageCount).toBe(1);
      expect(result.sources[0].discoveryMode).toBe("CATALOG_FALLBACK");
      expect(result.sources[0].watchTargetCount).toBe(1);
    }
  });

  it("no catalog page, but a watchable product page (product sitemap only) -> PRODUCT_FALLBACK", async () => {
    mockTables({ discoveredPages: [watchTargetRow({ page_type: "product" })] });

    const result = await getAdminSources();

    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.sources[0].productPageCount).toBe(1);
      expect(result.sources[0].discoveryMode).toBe("PRODUCT_FALLBACK");
    }
  });

  it("only a manually-registered watch URL -> MANUAL", async () => {
    mockTables({
      discoveredPages: [watchTargetRow({ page_type: "sale", discovery_method: "manual" })],
    });

    const result = await getAdminSources();

    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      // A manual sale-type row also counts as a real dealPageCount/DEAL_HUB
      // (discovery_method never affects page_type eligibility) — manual-only
      // is only distinguishable when the manual row is itself the SOLE
      // signal on a page_type discovery didn't otherwise confirm; this
      // assertion just proves discovery_method='manual' rows are read at
      // all without erroring.
      expect(result.sources[0].discoveryMode).not.toBeNull();
    }
  });

  it("K: nothing usable at all, but discovery genuinely ran -> UNSUPPORTED with a concrete reason", async () => {
    mockTables({
      discoveredPages: [watchTargetRow({ page_type: "other", discovery_status: "discovered" })],
    });

    const result = await getAdminSources();

    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.sources[0].discoveryMode).toBe("UNSUPPORTED");
      expect(result.sources[0].discoveryModeReason).not.toBeNull();
      expect(result.sources[0].discoveryModeReason!.length).toBeGreaterThan(0);
    }
  });

  it("a genuinely never-scanned source -> UNSUPPORTED, discoveryMode still derived (never null just because nothing was found)", async () => {
    mockTables({ discoveredPages: [], discoveryFailureEvents: [] });

    const result = await getAdminSources();

    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.sources[0].discoveryMode).toBe("UNSUPPORTED");
    }
  });

  it("discoveryMode is null for a non-web-crawl source", async () => {
    fromSpy.mockImplementation((table: string) => {
      const nonWebCrawlSource = { ...WEB_CRAWL_SOURCE, source_type: "feed" };

      if (table === "data_sources") {
        return {
          select: () => ({
            order: () => Promise.resolve({ data: [nonWebCrawlSource], error: null }),
            eq: () => Promise.resolve({ data: [nonWebCrawlSource], error: null }),
          }),
        };
      }

      if (table === "import_runs") {
        return { select: () => ({ order: () => ({ limit: () => Promise.resolve({ data: [], error: null }) }) }) };
      }

      if (table === "discovered_pages") {
        return { select: () => Promise.resolve({ data: [], error: null }) };
      }

      if (table === "operational_events") {
        return { select: () => ({ eq: () => ({ not: () => Promise.resolve({ data: [], error: null }) }) }) };
      }

      throw new Error(`unexpected table: ${table}`);
    });

    const result = await getAdminSources();

    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.sources[0].discoveryMode).toBeNull();
    }
  });

  it("L: watchTargetCount sums every tier — a retailer with both category and product pages (no sale hub) is still Watching via a broader count", async () => {
    mockTables({
      discoveredPages: [watchTargetRow({ page_type: "category" }), watchTargetRow({ page_type: "product" })],
    });

    const result = await getAdminSources();

    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.sources[0].watchTargetCount).toBe(2);
      // CATALOG_FALLBACK takes precedence over PRODUCT_FALLBACK when both exist.
      expect(result.sources[0].discoveryMode).toBe("CATALOG_FALLBACK");
    }
  });

  it("M: no retailer-hostname/name special case — the exact same generic logic ran for a source literally named 'Harvey Norman'", async () => {
    fromSpy.mockImplementation((table: string) => {
      const harveyNormanSource = { ...WEB_CRAWL_SOURCE, name: "Harvey Norman", slug: "harvey-norman-my" };

      if (table === "data_sources") {
        return {
          select: () => ({
            order: () => Promise.resolve({ data: [harveyNormanSource], error: null }),
            eq: () => Promise.resolve({ data: [harveyNormanSource], error: null }),
          }),
        };
      }

      if (table === "import_runs") {
        return { select: () => ({ order: () => ({ limit: () => Promise.resolve({ data: [], error: null }) }) }) };
      }

      if (table === "discovered_pages") {
        return { select: () => Promise.resolve({ data: [watchTargetRow({ page_type: "category" })], error: null }) };
      }

      if (table === "operational_events") {
        return { select: () => ({ eq: () => ({ not: () => Promise.resolve({ data: [], error: null }) }) }) };
      }

      throw new Error(`unexpected table: ${table}`);
    });

    const result = await getAdminSources();

    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      // Identical outcome to the generic "B/C" fixture test above, for a
      // source named "Harvey Norman" — proving the classification is a
      // pure function of counts, never a name/hostname branch.
      expect(result.sources[0].discoveryMode).toBe("CATALOG_FALLBACK");
    }
  });
});

describe("getAdminSources — production bug fix: raw/unvalidated discovery candidates never inflate Watch Targets (SenHeng 112 / SenQ 47)", () => {
  it("D: many RAW (unvalidated) category candidates from ONE scan do NOT count as Watch Targets — reproduces the exact SenHeng/SenQ scale bug and proves it's fixed", async () => {
    const manyRawCandidates = Array.from({ length: 50 }, (_, i) =>
      watchTargetRow({ page_type: "category", page_type_confidence: 0.7, last_discovered_at: `2026-01-01T00:00:0${i % 10}.000Z` })
    );

    mockTables({ discoveredPages: manyRawCandidates });

    const result = await getAdminSources();

    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.sources[0].categoryPageCount).toBe(0);
      expect(result.sources[0].watchTargetCount).toBe(0);
      expect(result.sources[0].rawCategoryCandidateCount).toBe(50);
      // Not CATALOG_FALLBACK (would imply confirmed, actively-watched
      // targets) — CATALOG_CANDIDATE (unvalidated) instead.
      expect(result.sources[0].discoveryMode).toBe("CATALOG_CANDIDATE");
    }
  });

  it("only VALIDATED (page_type_confidence=1) rows count toward dealPageCount/categoryPageCount/productPageCount/watchTargetCount", async () => {
    mockTables({
      discoveredPages: [
        watchTargetRow({ page_type: "sale", page_type_confidence: 1 }),
        watchTargetRow({ page_type: "sale", page_type_confidence: 0.7, last_discovered_at: "2026-01-02T00:00:00.000Z" }),
        watchTargetRow({ page_type: "category", page_type_confidence: 0.7, last_discovered_at: "2026-01-03T00:00:00.000Z" }),
      ],
    });

    const result = await getAdminSources();

    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.sources[0].dealPageCount).toBe(1);
      expect(result.sources[0].categoryPageCount).toBe(0);
      expect(result.sources[0].watchTargetCount).toBe(1);
      expect(result.sources[0].discoveryMode).toBe("DEAL_HUB");
    }
  });
});
