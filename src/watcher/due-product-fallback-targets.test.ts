import { beforeEach, describe, expect, it, vi } from "vitest";

const { fromSpy } = vi.hoisted(() => ({ fromSpy: vi.fn() }));

vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: { from: fromSpy } }));

import { DUE_TARGET_CANDIDATE_POOL_SIZE, MAX_ACTIVE_PRODUCT_TARGETS_PER_SOURCE } from "./config";
import { loadDueProductFallbackTargets } from "./due-product-fallback-targets";

const PRODUCT_ROW = {
  id: "page-1",
  url: "https://www.example.com/product/widget-pro",
  normalized_url: "https://www.example.com/product/widget-pro",
  data_source: {
    id: "source-1",
    slug: "harvey-norman-my",
    name: "Harvey Norman",
    is_active: true,
    source_type: "web-crawl",
    configuration: { version: 1, rootUrl: "https://www.example.com", hostname: "www.example.com" },
    marketplace_id: "marketplace-1",
  },
};

function mockDiscoveredPagesQuery(rows: unknown[]) {
  const builder: Record<string, unknown> = {};

  builder.select = vi.fn(() => builder);
  builder.eq = vi.fn(() => builder);
  builder.or = vi.fn(() => builder);
  builder.order = vi.fn(() => builder);
  builder.limit = vi.fn().mockResolvedValue({ data: rows, error: null });

  return builder;
}

function mockMarketplacesQuery(rows: unknown[]) {
  return { select: () => ({ in: () => Promise.resolve({ data: rows, error: null }) }) };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("loadDueProductFallbackTargets — generic Website Retailer discovery, Tier 3 (task Part A)", () => {
  it("E/G: returns a due 'product'-type page as a resolvable target (no deal hub, no catalog page needed)", async () => {
    fromSpy.mockImplementation((table: string) => {
      if (table === "discovered_pages") return mockDiscoveredPagesQuery([PRODUCT_ROW]);
      if (table === "marketplaces") return mockMarketplacesQuery([{ id: "marketplace-1", slug: "harvey-norman-my", name: "Harvey Norman" }]);
      throw new Error(`unexpected table ${table}`);
    });

    const result = await loadDueProductFallbackTargets(new Date("2026-01-01T00:00:00Z"), 3);

    expect(result).toEqual([
      {
        target: { discoveredPageId: "page-1", url: PRODUCT_ROW.url, normalizedUrl: PRODUCT_ROW.normalized_url },
        context: {
          dataSourceId: "source-1",
          sourceSlug: "harvey-norman-my",
          hostname: "www.example.com",
          marketplaceSlug: "harvey-norman-my",
          merchantName: "Harvey Norman",
          externalMerchantId: "harvey-norman-my",
          retailerName: "Harvey Norman",
        },
      },
    ]);
  });

  it("filters strictly on page_type='product', discovery_status='discovered', source active, web-crawl source_type only [J: excludes marketplace sources by construction]", async () => {
    const builder = mockDiscoveredPagesQuery([]);

    fromSpy.mockImplementation((table: string) => (table === "discovered_pages" ? builder : mockMarketplacesQuery([])));

    await loadDueProductFallbackTargets(new Date("2026-01-01T00:00:00Z"), 3);

    const eqCalls = (builder.eq as ReturnType<typeof vi.fn>).mock.calls;
    expect(eqCalls).toContainEqual(["page_type", "product"]);
    expect(eqCalls).toContainEqual(["discovery_status", "discovered"]);
    expect(eqCalls).toContainEqual(["data_source.is_active", true]);
    expect(eqCalls).toContainEqual(["data_source.source_type", "web-crawl"]);
  });

  it("H/F: orders oldest-due-first (nulls first) and queries a bounded candidate pool (wider than `limit` — fairness/cap selection happens in JS afterward)", async () => {
    const builder = mockDiscoveredPagesQuery([]);

    fromSpy.mockImplementation((table: string) => (table === "discovered_pages" ? builder : mockMarketplacesQuery([])));

    await loadDueProductFallbackTargets(new Date("2026-01-01T00:00:00Z"), 3);

    expect(builder.order).toHaveBeenCalledWith("last_checked_at", { ascending: true, nullsFirst: true });
    expect(builder.limit).toHaveBeenCalledWith(DUE_TARGET_CANDIDATE_POOL_SIZE);
  });

  it("G/H: a retailer with a far larger raw product pool than MAX_ACTIVE_PRODUCT_TARGETS_PER_SOURCE never dominates — another small retailer still gets represented", async () => {
    function rowFor(sourceId: string, sourceSlug: string, pageId: string) {
      return {
        id: pageId,
        url: `https://www.${sourceSlug}.com/product/${pageId}`,
        normalized_url: `https://www.${sourceSlug}.com/product/${pageId}`,
        data_source: {
          id: sourceId,
          slug: sourceSlug,
          name: sourceSlug,
          is_active: true,
          source_type: "web-crawl",
          configuration: { version: 1, rootUrl: `https://www.${sourceSlug}.com`, hostname: `www.${sourceSlug}.com` },
          marketplace_id: `marketplace-${sourceId}`,
        },
      };
    }

    const bigRetailerRows = Array.from({ length: 100 }, (_, i) => rowFor("source-big", "bigretailer", `big${i}`));
    const smallRetailerRows = Array.from({ length: 2 }, (_, i) => rowFor("source-small", "smallretailer", `small${i}`));

    fromSpy.mockImplementation((table: string) => {
      if (table === "discovered_pages") return mockDiscoveredPagesQuery([...bigRetailerRows, ...smallRetailerRows]);
      if (table === "marketplaces") {
        return mockMarketplacesQuery([
          { id: "marketplace-source-big", slug: "bigretailer", name: "Big Retailer" },
          { id: "marketplace-source-small", slug: "smallretailer", name: "Small Retailer" },
        ]);
      }
      throw new Error(`unexpected table ${table}`);
    });

    const result = await loadDueProductFallbackTargets(new Date("2026-01-01T00:00:00Z"), 4);

    expect(result).toHaveLength(4);
    expect(result.some((due) => due.context.sourceSlug === "smallretailer")).toBe(true);

    const fromBigOnly = await loadDueProductFallbackTargets(new Date("2026-01-01T00:00:00Z"), 100);
    const bigCount = fromBigOnly.filter((due) => due.context.sourceSlug === "bigretailer").length;

    expect(bigCount).toBeLessThanOrEqual(MAX_ACTIVE_PRODUCT_TARGETS_PER_SOURCE);
  });

  it("F: never queries at all when the caller passes a limit of 0 — bounded by construction, not merely by convention", async () => {
    await expect(loadDueProductFallbackTargets(new Date(), 0)).resolves.toEqual([]);
    expect(fromSpy).not.toHaveBeenCalled();
  });

  it("skips a row whose web-crawl configuration is invalid", async () => {
    const invalidConfigRow = { ...PRODUCT_ROW, data_source: { ...PRODUCT_ROW.data_source, configuration: {} } };

    fromSpy.mockImplementation((table: string) =>
      table === "discovered_pages"
        ? mockDiscoveredPagesQuery([invalidConfigRow])
        : mockMarketplacesQuery([{ id: "marketplace-1", slug: "harvey-norman-my", name: "Harvey Norman" }])
    );

    await expect(loadDueProductFallbackTargets(new Date(), 3)).resolves.toEqual([]);
  });

  it("degrades to an empty array on a query error, never throws", async () => {
    fromSpy.mockReturnValue({
      select: () => ({
        eq: () => ({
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

    await expect(loadDueProductFallbackTargets(new Date(), 3)).resolves.toEqual([]);
  });
});
