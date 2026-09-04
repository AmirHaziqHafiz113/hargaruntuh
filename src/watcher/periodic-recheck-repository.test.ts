import { beforeEach, describe, expect, it, vi } from "vitest";

const { fromSpy } = vi.hoisted(() => ({ fromSpy: vi.fn() }));

vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: { from: fromSpy } }));

import { loadDealHubProductRecheckCandidates, markProductPageObserved } from "./periodic-recheck-repository";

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
                        { normalized_url: "https://www.example.com/product/a", watch_last_discount_percent: 17, last_checked_at: "2020-01-01T00:00:00Z" },
                        { normalized_url: "https://www.example.com/product/b", watch_last_discount_percent: null, last_checked_at: "2021-01-01T00:00:00Z" },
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
                  { id: "listing-a", product_url: "https://www.example.com/product/a" },
                  { id: "listing-b", product_url: "https://www.example.com/product/b" },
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
                      data: [{ normalized_url: "https://www.example.com/product/never-ingested", watch_last_discount_percent: 40, last_checked_at: null }],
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
                      data: [{ normalized_url: "https://www.example.com/product/a", watch_last_discount_percent: 17, last_checked_at: "2020-01-01T00:00:00Z" }],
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
                  data: [{ id: "listing-a", product_url: "https://www.example.com/product/a", ai_verification: storedState }],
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

describe("markProductPageObserved — periodic-rotation follow-up", () => {
  it("stamps THIS product's own discovered_pages row (by data_source_id + normalized_url + page_type='product') with a fresh last_checked_at/updated_at", async () => {
    const eqCalls: Array<[string, unknown]> = [];
    const updatePayloads: unknown[] = [];

    fromSpy.mockImplementation((table: string) => {
      if (table === "discovered_pages") {
        return {
          update: (payload: unknown) => {
            updatePayloads.push(payload);

            const chain = {
              eq(col: string, val: unknown) {
                eqCalls.push([col, val]);

                if (eqCalls.length === 3) {
                  return Promise.resolve({ error: null });
                }

                return chain;
              },
            };

            return chain;
          },
        };
      }

      throw new Error(`unexpected table: ${table}`);
    });

    await markProductPageObserved("source-1", "https://www.example.com/product/a");

    expect(eqCalls).toEqual([
      ["data_source_id", "source-1"],
      ["normalized_url", "https://www.example.com/product/a"],
      ["page_type", "product"],
    ]);
    expect(updatePayloads).toHaveLength(1);
    const payload = updatePayloads[0] as { last_checked_at: string; updated_at: string };

    expect(payload.last_checked_at).toBe(payload.updated_at);
    expect(Number.isFinite(Date.parse(payload.last_checked_at))).toBe(true);
  });

  it("never throws on a query error — swallows and logs", async () => {
    fromSpy.mockReturnValue({
      update: () => ({ eq: () => ({ eq: () => ({ eq: () => Promise.resolve({ error: { message: "boom" } }) }) }) }),
    });

    await expect(markProductPageObserved("source-1", "https://www.example.com/product/a")).resolves.toBeUndefined();
  });

  it("never throws when the client itself throws", async () => {
    fromSpy.mockImplementation(() => {
      throw new Error("connection lost");
    });

    await expect(markProductPageObserved("source-1", "https://www.example.com/product/a")).resolves.toBeUndefined();
  });
});

describe("periodic-rotation acceptance: A/B/C future cooldown, A inspected then re-fetched, B sorts first next tick", () => {
  it("uses discovered_pages.last_checked_at (not listings.last_seen_at) so a real markProductPageObserved() write is immediately reflected in the NEXT loadDealHubProductRecheckCandidates() call, re-sorting rotation ahead of A", async () => {
    // Simulates a tiny in-memory `discovered_pages` table so markProductPageObserved()'s
    // write is genuinely visible to the NEXT loadDealHubProductRecheckCandidates() read —
    // proving the two functions are wired through the SAME field, not just independently
    // unit-tested in isolation.
    const table = new Map<string, { normalized_url: string; watch_last_discount_percent: number | null; last_checked_at: string | null }>([
      ["https://www.example.com/product/a", { normalized_url: "https://www.example.com/product/a", watch_last_discount_percent: 30, last_checked_at: "2020-01-01T00:00:00.000Z" }],
      ["https://www.example.com/product/b", { normalized_url: "https://www.example.com/product/b", watch_last_discount_percent: 30, last_checked_at: "2020-01-02T00:00:00.000Z" }],
      ["https://www.example.com/product/c", { normalized_url: "https://www.example.com/product/c", watch_last_discount_percent: 30, last_checked_at: "2020-01-03T00:00:00.000Z" }],
    ]);

    fromSpy.mockImplementation((tableName: string) => {
      if (tableName === "discovered_pages") {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                eq: () => ({
                  eq: () => Promise.resolve({ data: Array.from(table.values()), error: null }),
                }),
              }),
            }),
          }),
          update: (payload: { last_checked_at: string; updated_at: string }) => ({
            eq: (_col1: string, dataSourceId: string) => ({
              eq: (_col2: string, normalizedUrl: string) => ({
                eq: () => {
                  const row = table.get(normalizedUrl);

                  if (row) {
                    row.last_checked_at = payload.last_checked_at;
                  }

                  return Promise.resolve({ error: dataSourceId ? null : null });
                },
              }),
            }),
          }),
        };
      }

      if (tableName === "listings") {
        return { select: () => ({ in: () => Promise.resolve({ data: [], error: null }) }) };
      }

      throw new Error(`unexpected table: ${tableName}`);
    });

    const { selectPeriodicRecheckCandidates } = await import("./periodic-recheck");

    // All three are future-cooldown (rank 5 merges regardless of aiVerification=null,
    // which is tier 2 "never verified" here — but with no aiVerification distinction,
    // ranking falls to rank 2 for all three, sorted by discount then lastObservedAt).
    // Tick N: A is oldest (2020-01-01) so it sorts first.
    const before = await loadDealHubProductRecheckCandidates("source-1", "https://www.example.com/hot-deals");
    const orderedBefore = selectPeriodicRecheckCandidates(before, 10, new Date("2026-01-01T00:00:00.000Z"));

    expect(orderedBefore[0].url).toBe("https://www.example.com/product/a");

    // Tick N: A is inspected, fetch succeeds (price unchanged) — the shared
    // write path stamps A's own discovered_pages row right now.
    await markProductPageObserved("source-1", "https://www.example.com/product/a");

    // Tick N+1: re-read candidates fresh — A's own last_checked_at is now the
    // NEWEST of the three, so B (still 2020-01-02, now the oldest) must sort first.
    const after = await loadDealHubProductRecheckCandidates("source-1", "https://www.example.com/hot-deals");
    const orderedAfter = selectPeriodicRecheckCandidates(after, 10, new Date("2026-01-01T00:01:00.000Z"));

    expect(orderedAfter[0].url).toBe("https://www.example.com/product/b");
  });
});
