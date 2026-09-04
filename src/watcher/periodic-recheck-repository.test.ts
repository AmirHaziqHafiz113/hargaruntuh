import { beforeEach, describe, expect, it, vi } from "vitest";

const { fromSpy } = vi.hoisted(() => ({ fromSpy: vi.fn() }));

vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: { from: fromSpy } }));

import { loadDealHubProductRecheckCandidates } from "./periodic-recheck-repository";

beforeEach(() => {
  vi.clearAllMocks();
});

/** Builds a chainable discovered_pages query mock that asserts every `.eq()` scope it received. */
function discoveredPagesQuery(assertScopes: (scopes: Array<[string, unknown]>) => void, rows: unknown[]) {
  const scopes: Array<[string, unknown]> = [];

  const chain = {
    eq(col: string, val: unknown) {
      scopes.push([col, val]);

      if (scopes.length === 4) {
        assertScopes(scopes);

        return Promise.resolve({ data: rows, error: null });
      }

      return chain;
    },
  };

  return { select: () => chain };
}

describe("loadDealHubProductRecheckCandidates — eligibility (task item 4: never a catalogue crawler)", () => {
  it("scopes to this exact watch page's own discovered_from, page_type='product', discovery_status='discovered'", async () => {
    fromSpy.mockImplementation((table: string) => {
      if (table === "discovered_pages") {
        return discoveredPagesQuery((scopes) => {
          expect(scopes).toEqual([
            ["data_source_id", "source-1"],
            ["discovered_from", "https://www.example.com/hot-deals"],
            ["page_type", "product"],
            ["discovery_status", "discovered"],
          ]);
        }, []);
      }

      throw new Error(`unexpected table: ${table}`);
    });

    await loadDealHubProductRecheckCandidates("source-1", "https://www.example.com/hot-deals");

    expect(fromSpy).toHaveBeenCalledWith("discovered_pages");
  });

  it("returns an empty array (never throws) when nothing is registered from this hub — an ordinary catalogue page has nothing eligible", async () => {
    fromSpy.mockReturnValue({
      select: () => ({ eq: () => ({ eq: () => ({ eq: () => ({ eq: () => Promise.resolve({ data: [], error: null }) }) }) }) }),
    });

    await expect(loadDealHubProductRecheckCandidates("source-1", "https://www.example.com/hot-deals")).resolves.toEqual([]);
    expect(fromSpy).toHaveBeenCalledTimes(1);
    expect(fromSpy).not.toHaveBeenCalledWith("listings");
    expect(fromSpy).not.toHaveBeenCalledWith("deals");
  });

  it("degrades to an empty array on a discovered_pages query error, never throws", async () => {
    fromSpy.mockReturnValue({
      select: () => ({ eq: () => ({ eq: () => ({ eq: () => ({ eq: () => Promise.resolve({ data: null, error: { message: "boom" } }) }) }) }) }),
    });

    await expect(loadDealHubProductRecheckCandidates("source-1", "https://www.example.com/hot-deals")).resolves.toEqual([]);
  });
});

describe("loadDealHubProductRecheckCandidates — assembles priority facts", () => {
  it("joins discount%, last-observed timestamp, and priority deal status per url", async () => {
    fromSpy.mockImplementation((table: string) => {
      if (table === "discovered_pages") {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                eq: () => ({
                  eq: () =>
                    Promise.resolve({
                      data: [
                        { normalized_url: "https://www.example.com/product/a", watch_last_discount_percent: 17 },
                        { normalized_url: "https://www.example.com/product/b", watch_last_discount_percent: null },
                      ],
                      error: null,
                    }),
                }),
              }),
            }),
          }),
        };
      }

      if (table === "listings") {
        return {
          select: () => ({
            in: () =>
              Promise.resolve({
                data: [
                  { id: "listing-a", product_url: "https://www.example.com/product/a", last_seen_at: "2020-01-01T00:00:00Z" },
                  { id: "listing-b", product_url: "https://www.example.com/product/b", last_seen_at: "2021-01-01T00:00:00Z" },
                ],
                error: null,
              }),
          }),
        };
      }

      if (table === "deals") {
        return {
          select: () => ({
            in: () => ({
              in: () => Promise.resolve({ data: [{ listing_id: "listing-a" }], error: null }),
            }),
          }),
        };
      }

      throw new Error(`unexpected table: ${table}`);
    });

    const result = await loadDealHubProductRecheckCandidates("source-1", "https://www.example.com/hot-deals");

    expect(result).toEqual([
      {
        url: "https://www.example.com/product/a",
        discountPercent: 17,
        hasPriorityDealStatus: true,
        lastObservedAt: "2020-01-01T00:00:00Z",
        aiVerification: null,
      },
      {
        url: "https://www.example.com/product/b",
        discountPercent: null,
        hasPriorityDealStatus: false,
        lastObservedAt: "2021-01-01T00:00:00Z",
        aiVerification: null,
      },
    ]);
  });

  it("yields a product with no listings row at all as eligible, with null observation and no priority status", async () => {
    fromSpy.mockImplementation((table: string) => {
      if (table === "discovered_pages") {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                eq: () => ({
                  eq: () =>
                    Promise.resolve({
                      data: [{ normalized_url: "https://www.example.com/product/never-ingested", watch_last_discount_percent: 40 }],
                      error: null,
                    }),
                }),
              }),
            }),
          }),
        };
      }

      if (table === "listings") {
        return { select: () => ({ in: () => Promise.resolve({ data: [], error: null }) }) };
      }

      throw new Error(`unexpected table: ${table}`);
    });

    const result = await loadDealHubProductRecheckCandidates("source-1", "https://www.example.com/hot-deals");

    expect(result).toEqual([
      {
        url: "https://www.example.com/product/never-ingested",
        discountPercent: 40,
        hasPriorityDealStatus: false,
        lastObservedAt: null,
        aiVerification: null,
      },
    ]);
    expect(fromSpy).not.toHaveBeenCalledWith("deals");
  });

  it("scheduled-capacity prioritization follow-up: reads and parses ai_verification from the SAME existing listings query, never a second per-product read", async () => {
    const storedState = {
      version: 1,
      fingerprint: "fp",
      verdict: "UNCERTAIN",
      confidence: 60,
      reason: "x",
      verifiedAt: "2026-09-03T00:00:00.000Z",
      nextEligibleAt: "2026-09-04T12:00:00.000Z",
      provider: "deepseek",
      model: "x",
    };
    let listingsSelectColumns: string | undefined;

    fromSpy.mockImplementation((table: string) => {
      if (table === "discovered_pages") {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                eq: () => ({
                  eq: () =>
                    Promise.resolve({
                      data: [{ normalized_url: "https://www.example.com/product/a", watch_last_discount_percent: 17 }],
                      error: null,
                    }),
                }),
              }),
            }),
          }),
        };
      }

      if (table === "listings") {
        return {
          select: (columns: string) => {
            listingsSelectColumns = columns;

            return {
              in: () =>
                Promise.resolve({
                  data: [{ id: "listing-a", product_url: "https://www.example.com/product/a", last_seen_at: "2020-01-01T00:00:00Z", ai_verification: storedState }],
                  error: null,
                }),
            };
          },
        };
      }

      if (table === "deals") {
        return { select: () => ({ in: () => ({ in: () => Promise.resolve({ data: [], error: null }) }) }) };
      }

      throw new Error(`unexpected table: ${table}`);
    });

    const result = await loadDealHubProductRecheckCandidates("source-1", "https://www.example.com/hot-deals");

    expect(listingsSelectColumns).toContain("ai_verification");
    expect(fromSpy).toHaveBeenCalledTimes(3); // discovered_pages + listings + deals — never a 4th, per-product query.
    expect(result[0].aiVerification).toEqual(storedState);
  });
});
