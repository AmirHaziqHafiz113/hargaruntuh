import { beforeEach, describe, expect, it, vi } from "vitest";

const { fromSpy, upsertDiscoveredPagesMock } = vi.hoisted(() => ({
  fromSpy: vi.fn(),
  upsertDiscoveredPagesMock: vi.fn(),
}));

vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: { from: fromSpy } }));
vi.mock("@/ingestion/adapters/web-crawl/discovery/repository", () => ({ upsertDiscoveredPages: upsertDiscoveredPagesMock }));

import { VALIDATED_PAGE_TYPE_CONFIDENCE } from "./due-watch-targets";
import {
  loadKnownDiscountPercents,
  loadKnownProductUrls,
  loadWatchSnapshot,
  loadWatchTargets,
  markWatchPageCheckFailed,
  registerNewProductLinks,
  saveKnownDiscountPercents,
  saveWatchSnapshot,
} from "./watch-page-repository";

beforeEach(() => {
  vi.clearAllMocks();
});

describe("loadWatchTargets — reuses discovered_pages, page_type IN ('sale','category') [generic Website Retailer discovery, Part A Tier 1+2]", () => {
  it("scopes the query to page_type in (sale, category) and discovery_status discovered", async () => {
    fromSpy.mockReturnValue({
      select: () => ({
        eq: (col: string, val: unknown) => {
          expect(col).toBe("data_source_id");
          expect(val).toBe("source-1");

          return {
            in: (col2: string, val2: unknown) => {
              expect(col2).toBe("page_type");
              expect(val2).toEqual(["sale", "category"]);

              return {
                eq: (col3: string, val3: unknown) => {
                  expect(col3).toBe("page_type_confidence");
                  expect(val3).toBe(VALIDATED_PAGE_TYPE_CONFIDENCE);

                  return {
                    eq: (col4: string, val4: unknown) => {
                      expect(col4).toBe("discovery_status");
                      expect(val4).toBe("discovered");

                      return Promise.resolve({ data: [], error: null });
                    },
                  };
                },
              };
            },
          };
        },
      }),
    });

    await loadWatchTargets("source-1");

    expect(fromSpy).toHaveBeenCalledWith("discovered_pages");
  });

  it("maps rows to WatchTarget shape", async () => {
    fromSpy.mockReturnValue({
      select: () => ({
        eq: () => ({
          in: () => ({
            eq: () => ({
              eq: () =>
                Promise.resolve({
                  data: [{ id: "page-1", url: "https://www.example.com/hot-deals", normalized_url: "https://www.example.com/hot-deals" }],
                  error: null,
                }),
            }),
          }),
        }),
      }),
    });

    const result = await loadWatchTargets("source-1");

    expect(result).toEqual([
      { discoveredPageId: "page-1", url: "https://www.example.com/hot-deals", normalizedUrl: "https://www.example.com/hot-deals" },
    ]);
  });

  it("requires page_type_confidence = VALIDATED_PAGE_TYPE_CONFIDENCE (production bug fix — never a raw/unvalidated candidate)", async () => {
    let capturedConfidenceArgs: unknown[] = [];

    fromSpy.mockReturnValue({
      select: () => ({
        eq: () => ({
          in: () => ({
            eq: (...args: unknown[]) => {
              capturedConfidenceArgs = args;

              return { eq: () => Promise.resolve({ data: [], error: null }) };
            },
          }),
        }),
      }),
    });

    await loadWatchTargets("source-1");

    expect(capturedConfidenceArgs).toEqual(["page_type_confidence", VALIDATED_PAGE_TYPE_CONFIDENCE]);
  });

  it("degrades to an empty array on a query error, never throws", async () => {
    fromSpy.mockReturnValue({
      select: () => ({ eq: () => ({ in: () => ({ eq: () => ({ eq: () => Promise.resolve({ data: null, error: { message: "boom" } }) }) }) }) }),
    });

    await expect(loadWatchTargets("source-1")).resolves.toEqual([]);
  });
});

describe("loadWatchSnapshot", () => {
  it("returns the stored fingerprint", async () => {
    fromSpy.mockReturnValue({
      select: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: { watch_fingerprint: "abc123" }, error: null }) }) }),
    });

    await expect(loadWatchSnapshot("page-1")).resolves.toEqual({ status: "ok", snapshot: { fingerprint: "abc123" } });
  });

  it("returns a null fingerprint (never checked before) for a row that genuinely has no stored fingerprint yet", async () => {
    fromSpy.mockReturnValue({
      select: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: { watch_fingerprint: null }, error: null }) }) }),
    });

    await expect(loadWatchSnapshot("page-1")).resolves.toEqual({ status: "ok", snapshot: { fingerprint: null } });
  });

  it("returns a lookup error (never a false 'first run') when the row itself is missing", async () => {
    fromSpy.mockReturnValue({
      select: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: null, error: null }) }) }),
    });

    await expect(loadWatchSnapshot("page-1")).resolves.toEqual({ status: "error" });
  });

  it("returns a lookup error on a query failure, never throws", async () => {
    fromSpy.mockReturnValue({
      select: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: null, error: { message: "boom" } }) }) }),
    });

    await expect(loadWatchSnapshot("page-1")).resolves.toEqual({ status: "error" });
  });
});

describe("saveWatchSnapshot", () => {
  it("always advances last_checked_at, and rewrites watch_fingerprint/watch_last_changed_at only when changed", async () => {
    const updateSpy = vi.fn().mockReturnValue({ eq: () => Promise.resolve({ error: null }) });
    fromSpy.mockReturnValue({ update: updateSpy });

    await saveWatchSnapshot("page-1", { fingerprint: "new-fp", changed: true });

    const payload = updateSpy.mock.calls[0][0];
    expect(payload).toHaveProperty("last_checked_at");
    expect(payload.watch_fingerprint).toBe("new-fp");
    expect(payload).toHaveProperty("watch_last_changed_at");
  });

  it("does not touch watch_fingerprint/watch_last_changed_at when unchanged", async () => {
    const updateSpy = vi.fn().mockReturnValue({ eq: () => Promise.resolve({ error: null }) });
    fromSpy.mockReturnValue({ update: updateSpy });

    await saveWatchSnapshot("page-1", { fingerprint: "same-fp", changed: false });

    const payload = updateSpy.mock.calls[0][0];
    expect(payload).not.toHaveProperty("watch_fingerprint");
    expect(payload).not.toHaveProperty("watch_last_changed_at");
    expect(payload).toHaveProperty("last_checked_at");
  });
});

describe("markWatchPageCheckFailed — backoff (Step 0 Part 17)", () => {
  it("advances only last_checked_at, never watch_fingerprint/watch_last_changed_at", async () => {
    const updateSpy = vi.fn().mockReturnValue({ eq: () => Promise.resolve({ error: null }) });
    fromSpy.mockReturnValue({ update: updateSpy });

    await markWatchPageCheckFailed("page-1");

    expect(fromSpy).toHaveBeenCalledWith("discovered_pages");
    const payload = updateSpy.mock.calls[0][0];
    expect(payload).toHaveProperty("last_checked_at");
    expect(payload).not.toHaveProperty("watch_fingerprint");
    expect(payload).not.toHaveProperty("watch_last_changed_at");
  });

  it("never throws on a query error", async () => {
    const updateSpy = vi.fn().mockReturnValue({ eq: () => Promise.resolve({ error: { message: "boom" } }) });
    fromSpy.mockReturnValue({ update: updateSpy });

    await expect(markWatchPageCheckFailed("page-1")).resolves.toBeUndefined();
  });

  it("never throws when the client itself throws", async () => {
    fromSpy.mockImplementation(() => {
      throw new Error("boom");
    });

    await expect(markWatchPageCheckFailed("page-1")).resolves.toBeUndefined();
  });
});

describe("loadKnownProductUrls", () => {
  it("returns an empty set for an empty candidate list without querying", async () => {
    await expect(loadKnownProductUrls("source-1", [])).resolves.toEqual(new Set());
    expect(fromSpy).not.toHaveBeenCalled();
  });

  it("returns the set of already-known normalized_url values", async () => {
    fromSpy.mockReturnValue({
      select: () => ({
        eq: () => ({
          in: () => Promise.resolve({ data: [{ normalized_url: "https://www.example.com/product/widget-1" }], error: null }),
        }),
      }),
    });

    const result = await loadKnownProductUrls("source-1", ["https://www.example.com/product/widget-1"]);

    expect(result).toEqual(new Set(["https://www.example.com/product/widget-1"]));
  });
});

describe("loadKnownDiscountPercents — v3 discount-delta prior value (task item 1)", () => {
  it("returns an empty map for an empty url list without querying", async () => {
    await expect(loadKnownDiscountPercents("source-1", [])).resolves.toEqual(new Map());
    expect(fromSpy).not.toHaveBeenCalled();
  });

  it("returns the stored watch_last_discount_percent per normalized_url, skipping nulls", async () => {
    fromSpy.mockReturnValue({
      select: () => ({
        eq: () => ({
          in: () =>
            Promise.resolve({
              data: [
                { normalized_url: "https://www.example.com/product/a", watch_last_discount_percent: 17 },
                { normalized_url: "https://www.example.com/product/b", watch_last_discount_percent: null },
              ],
              error: null,
            }),
        }),
      }),
    });

    const result = await loadKnownDiscountPercents("source-1", [
      "https://www.example.com/product/a",
      "https://www.example.com/product/b",
    ]);

    expect(result).toEqual(new Map([["https://www.example.com/product/a", 17]]));
  });

  it("degrades to an empty map on a query error, never throws", async () => {
    fromSpy.mockReturnValue({
      select: () => ({ eq: () => ({ in: () => Promise.resolve({ data: null, error: { message: "boom" } }) }) }),
    });

    await expect(loadKnownDiscountPercents("source-1", ["https://www.example.com/product/a"])).resolves.toEqual(new Map());
  });
});

describe("saveKnownDiscountPercents", () => {
  it("does nothing for an empty entry list", async () => {
    await saveKnownDiscountPercents("source-1", []);

    expect(fromSpy).not.toHaveBeenCalled();
  });

  it("updates watch_last_discount_percent per url, scoped to the data source", async () => {
    const eqCalls: Array<[string, unknown]> = [];
    const updateSpy = vi.fn().mockReturnValue({
      eq: (col: string, val: unknown) => {
        eqCalls.push([col, val]);

        return { eq: (col2: string, val2: unknown) => {
          eqCalls.push([col2, val2]);

          return Promise.resolve({ error: null });
        } };
      },
    });
    fromSpy.mockReturnValue({ update: updateSpy });

    await saveKnownDiscountPercents("source-1", [{ url: "https://www.example.com/product/a", discountPercent: 28 }]);

    expect(updateSpy.mock.calls[0][0]).toMatchObject({ watch_last_discount_percent: 28 });
    expect(eqCalls).toContainEqual(["data_source_id", "source-1"]);
    expect(eqCalls).toContainEqual(["normalized_url", "https://www.example.com/product/a"]);
  });
});

describe("registerNewProductLinks — reuses the existing discovery upsert (task item 1)", () => {
  it("does not call upsertDiscoveredPages for an empty list", async () => {
    await registerNewProductLinks("source-1", "www.example.com", "https://www.example.com/hot-deals", []);

    expect(upsertDiscoveredPagesMock).not.toHaveBeenCalled();
  });

  it("upserts each new URL with discoveryMethod 'link' and discoveredFrom the watch page URL", async () => {
    upsertDiscoveredPagesMock.mockResolvedValue({ inserted: 1, updated: 0 });

    await registerNewProductLinks("source-1", "www.example.com", "https://www.example.com/hot-deals", [
      "https://www.example.com/product/widget-1",
    ]);

    expect(upsertDiscoveredPagesMock).toHaveBeenCalledWith(
      "source-1",
      expect.arrayContaining([
        expect.objectContaining({
          rawUrl: "https://www.example.com/product/widget-1",
          normalizedUrl: "https://www.example.com/product/widget-1",
          discoveryMethod: "link",
          discoveredFrom: "https://www.example.com/hot-deals",
          discoveryStatus: "discovered",
        }),
      ])
    );
  });
});
