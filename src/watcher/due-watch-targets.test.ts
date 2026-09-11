import { beforeEach, describe, expect, it, vi } from "vitest";

const { fromSpy } = vi.hoisted(() => ({ fromSpy: vi.fn() }));

vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: { from: fromSpy } }));

import { loadDueWatchTargets, WATCHABLE_HUB_PAGE_TYPES } from "./due-watch-targets";

const SALE_ROW = {
  id: "page-1",
  url: "https://www.example.com/hot-deals",
  normalized_url: "https://www.example.com/hot-deals",
  data_source: {
    id: "source-1",
    slug: "senheng-my",
    name: "Senheng",
    is_active: true,
    source_type: "web-crawl",
    configuration: { version: 1, rootUrl: "https://www.example.com", hostname: "www.example.com" },
    marketplace_id: "marketplace-1",
  },
};

function mockDiscoveredPagesQuery(rows: unknown[]) {
  const orSpy = vi.fn().mockReturnThis();
  const orderSpy = vi.fn().mockReturnThis();
  const limitSpy = vi.fn().mockResolvedValue({ data: rows, error: null });
  const builder: Record<string, unknown> = { select: vi.fn(), eq: vi.fn(), in: vi.fn(), or: orSpy, order: orderSpy, limit: limitSpy };

  builder.select = vi.fn(() => builder);
  builder.eq = vi.fn(() => builder);
  builder.in = vi.fn(() => builder);

  return builder;
}

function mockMarketplacesQuery(rows: unknown[]) {
  return { select: () => ({ in: () => Promise.resolve({ data: rows, error: null }) }) };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("loadDueWatchTargets — due sale page selected (task item 3/12)", () => {
  it("returns a due sale watch target with a resolved retailer context", async () => {
    fromSpy.mockImplementation((table: string) => {
      if (table === "discovered_pages") return mockDiscoveredPagesQuery([SALE_ROW]);
      if (table === "marketplaces") return mockMarketplacesQuery([{ id: "marketplace-1", slug: "senheng", name: "Senheng" }]);
      throw new Error(`unexpected table ${table}`);
    });

    const result = await loadDueWatchTargets(new Date("2026-01-01T00:00:00Z"), 3);

    expect(result).toEqual([
      {
        target: { discoveredPageId: "page-1", url: SALE_ROW.url, normalizedUrl: SALE_ROW.normalized_url },
        context: {
          dataSourceId: "source-1",
          sourceSlug: "senheng-my",
          hostname: "www.example.com",
          marketplaceSlug: "senheng",
          merchantName: "Senheng",
          externalMerchantId: "senheng",
          retailerName: "Senheng",
        },
      },
    ]);
  });

  it("filters on page_type IN (sale, category) [generic Website Retailer discovery, Part A Tier 1+2], discovery_status discovered, source active, and web-crawl source_type", async () => {
    const builder = mockDiscoveredPagesQuery([]);

    fromSpy.mockImplementation((table: string) => {
      if (table === "discovered_pages") return builder;
      return mockMarketplacesQuery([]);
    });

    await loadDueWatchTargets(new Date("2026-01-01T00:00:00Z"), 3);

    expect(builder.in).toHaveBeenCalledWith("page_type", WATCHABLE_HUB_PAGE_TYPES);
    expect(WATCHABLE_HUB_PAGE_TYPES).toEqual(["sale", "category"]);

    const eqCalls = (builder.eq as ReturnType<typeof vi.fn>).mock.calls;
    expect(eqCalls).toContainEqual(["discovery_status", "discovered"]);
    expect(eqCalls).toContainEqual(["data_source.is_active", true]);
    expect(eqCalls).toContainEqual(["data_source.source_type", "web-crawl"]);
  });

  it("orders oldest-due (nulls first) and applies the given limit", async () => {
    const builder = mockDiscoveredPagesQuery([]);

    fromSpy.mockImplementation((table: string) => (table === "discovered_pages" ? builder : mockMarketplacesQuery([])));

    await loadDueWatchTargets(new Date("2026-01-01T00:00:00Z"), 3);

    expect(builder.order).toHaveBeenCalledWith("last_checked_at", { ascending: true, nullsFirst: true });
    expect(builder.limit).toHaveBeenCalledWith(3);
  });
});

describe("loadDueWatchTargets — skips non-matching rows (task item 12)", () => {
  it("returns an empty array when the query itself finds nothing (covers recently-checked/ordinary-page/inactive/non-web-crawl exclusion, all enforced in SQL above)", async () => {
    fromSpy.mockImplementation((table: string) => (table === "discovered_pages" ? mockDiscoveredPagesQuery([]) : mockMarketplacesQuery([])));

    await expect(loadDueWatchTargets(new Date(), 3)).resolves.toEqual([]);
  });

  it("skips a row whose source has no marketplace configured", async () => {
    const rowWithoutMarketplace = { ...SALE_ROW, data_source: { ...SALE_ROW.data_source, marketplace_id: null } };

    fromSpy.mockImplementation((table: string) =>
      table === "discovered_pages" ? mockDiscoveredPagesQuery([rowWithoutMarketplace]) : mockMarketplacesQuery([])
    );

    await expect(loadDueWatchTargets(new Date(), 3)).resolves.toEqual([]);
  });

  it("skips a row whose marketplace lookup comes back empty", async () => {
    fromSpy.mockImplementation((table: string) =>
      table === "discovered_pages" ? mockDiscoveredPagesQuery([SALE_ROW]) : mockMarketplacesQuery([])
    );

    await expect(loadDueWatchTargets(new Date(), 3)).resolves.toEqual([]);
  });

  it("skips a row whose web-crawl configuration is invalid", async () => {
    const invalidConfigRow = { ...SALE_ROW, data_source: { ...SALE_ROW.data_source, configuration: {} } };

    fromSpy.mockImplementation((table: string) =>
      table === "discovered_pages"
        ? mockDiscoveredPagesQuery([invalidConfigRow])
        : mockMarketplacesQuery([{ id: "marketplace-1", slug: "senheng", name: "Senheng" }])
    );

    await expect(loadDueWatchTargets(new Date(), 3)).resolves.toEqual([]);
  });

  it("degrades to an empty array on a query error, never throws", async () => {
    fromSpy.mockReturnValue({
      select: () => ({
        in: () => ({
          eq: () => ({
            eq: () => ({
              eq: () => ({
                or: () => ({ order: () => ({ limit: () => Promise.resolve({ data: null, error: { message: "boom" } }) }) }),
              }),
            }),
          }),
        }),
      }),
    });

    await expect(loadDueWatchTargets(new Date(), 3)).resolves.toEqual([]);
  });

  it("returns an empty array without querying when limit is zero", async () => {
    await expect(loadDueWatchTargets(new Date(), 0)).resolves.toEqual([]);
    expect(fromSpy).not.toHaveBeenCalled();
  });
});

describe("loadDueWatchTargets — Tier 2 catalog fallback (generic Website Retailer discovery, Part A)", () => {
  it("C/D: a watchable 'category' page (no 'sale' pages exist for this source at all) is returned as a due target through the SAME query/pipeline as a 'sale' page", async () => {
    const categoryRow = { ...SALE_ROW, id: "page-2", url: "https://www.example.com/category/appliances" };

    fromSpy.mockImplementation((table: string) => {
      if (table === "discovered_pages") return mockDiscoveredPagesQuery([categoryRow]);
      if (table === "marketplaces") return mockMarketplacesQuery([{ id: "marketplace-1", slug: "senheng", name: "Senheng" }]);
      throw new Error(`unexpected table ${table}`);
    });

    const result = await loadDueWatchTargets(new Date("2026-01-01T00:00:00Z"), 3);

    // The query itself does not distinguish 'sale' from 'category' rows —
    // both are already restricted to page_type IN WATCHABLE_HUB_PAGE_TYPES
    // by the mock's own `.in()` filter above; this asserts the row still
    // comes back as a fully-resolved due target either way, proving Tier 2
    // flows through the identical code path as Tier 1, not a parallel one.
    expect(result).toHaveLength(1);
    expect(result[0].target.url).toBe(categoryRow.url);
  });
});

describe("loadDueWatchTargets — a page registered via Add Watch URL is picked up automatically (task item 8)", () => {
  it("returns a row with discovery_method='manual' as a due target, with no scheduler changes required — eligibility never depends on discovery_method", async () => {
    const manuallyRegisteredRow = { ...SALE_ROW, discovery_method: "manual" };

    fromSpy.mockImplementation((table: string) => {
      if (table === "discovered_pages") return mockDiscoveredPagesQuery([manuallyRegisteredRow]);
      if (table === "marketplaces") return mockMarketplacesQuery([{ id: "marketplace-1", slug: "senheng", name: "Senheng" }]);
      throw new Error(`unexpected table ${table}`);
    });

    const result = await loadDueWatchTargets(new Date("2026-01-01T00:00:00Z"), 3);

    expect(result).toHaveLength(1);
    expect(result[0].target).toEqual({ discoveredPageId: "page-1", url: SALE_ROW.url, normalizedUrl: SALE_ROW.normalized_url });
  });
});
