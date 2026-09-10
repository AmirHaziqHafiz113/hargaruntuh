/**
 * runIngestion() end-to-end, exercised through handOffDealWatchCandidates()
 * (the watcher's own real entry point) — production-diagnosis follow-up
 * (Part 12/13): "a dynamically-onboarded web-crawl retailer must persist
 * its factual product/listing/price observation without needing a
 * statically-registered adapter." handOffDealWatchCandidates()/runIngestion()
 * never consult src/ingestion/registry.ts or dynamic-registry.ts at all —
 * this test proves it by never mocking either module and by never
 * registering the fake "senheng-my" source anywhere but the fake
 * `data_sources` row below.
 *
 * Only the database boundary (./repository) is faked, with a small
 * in-memory store — the SAME "fake the repository, run the real engine"
 * posture src/deals/step1-pipeline.integration.test.ts already uses for
 * the deal-candidate pipeline.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const fakes = vi.hoisted(() => {
  interface FakeListing {
    id: string;
    productId: string;
    marketplaceId: string;
    externalProductId: string;
    externalVariantId: string;
    currentPrice: number;
    originalPrice: number | null;
  }

  const store = {
    products: [] as Array<{ id: string; name: string }>,
    listings: [] as FakeListing[],
    priceHistory: [] as Array<{ listingId: string; price: number; originalPrice: number | null }>,
    idCounter: 0,
  };

  const DATA_SOURCE = { id: "source-1", slug: "senheng-my", isActive: true };
  const MARKETPLACE_ID = "marketplace-1";

  function nextId(prefix: string): string {
    store.idCounter += 1;

    return `${prefix}-${store.idCounter}`;
  }

  function reset(): void {
    store.products.length = 0;
    store.listings.length = 0;
    store.priceHistory.length = 0;
    store.idCounter = 0;
  }

  async function findDataSource(slug: string) {
    return slug === DATA_SOURCE.slug ? { id: DATA_SOURCE.id, slug: DATA_SOURCE.slug, isActive: DATA_SOURCE.isActive } : null;
  }

  const createImportRun = vi.fn(async (): Promise<string> => nextId("run"));

  async function finishImportRun(): Promise<boolean> {
    return true;
  }

  async function markDataSourceSuccess(): Promise<void> {}

  async function recordHeartbeatAndCheckCancellation() {
    return { outcome: "ok" as const, cancellationRequested: false };
  }

  async function recordImportError(): Promise<boolean> {
    return true;
  }

  async function loadMarketplaceIds(): Promise<Map<string, string>> {
    return new Map([["senheng", MARKETPLACE_ID]]);
  }

  async function loadCategoryIds(): Promise<Map<string, string>> {
    return new Map();
  }

  async function resolveMerchantId(): Promise<string> {
    return "merchant-1";
  }

  async function persistListing(
    listing: { externalProductId: string; externalVariantId: string; title: string; currentPrice: number; originalPrice?: number },
    context: { marketplaceId: string }
  ) {
    const existing = store.listings.find(
      (row) =>
        row.marketplaceId === context.marketplaceId &&
        row.externalProductId === listing.externalProductId &&
        row.externalVariantId === listing.externalVariantId
    );

    if (existing) {
      const priceChanged = existing.currentPrice !== listing.currentPrice;

      existing.currentPrice = listing.currentPrice;
      existing.originalPrice = listing.originalPrice ?? null;

      return { listingId: existing.id, created: false, priceChanged };
    }

    const productId = nextId("product");

    store.products.push({ id: productId, name: listing.title });

    const id = nextId("listing");

    store.listings.push({
      id,
      productId,
      marketplaceId: context.marketplaceId,
      externalProductId: listing.externalProductId,
      externalVariantId: listing.externalVariantId,
      currentPrice: listing.currentPrice,
      originalPrice: listing.originalPrice ?? null,
    });

    return { listingId: id, created: true, priceChanged: true };
  }

  async function insertPriceHistory(listingId: string, price: number, originalPrice?: number): Promise<void> {
    store.priceHistory.push({ listingId, price, originalPrice: originalPrice ?? null });
  }

  // Fake mirrors the real function's `priceChanged` passthrough exactly —
  // none of these fakes track observed_at timestamps, so the "routine
  // weekly snapshot" branch (shouldRecordPriceHistorySnapshot.test.ts's own
  // dedicated coverage) never applies here; this keeps every existing
  // "skip on unchanged price" assertion in this file true, unchanged.
  async function shouldRecordPriceHistorySnapshot(_listingId: string, priceChanged: boolean): Promise<boolean> {
    return priceChanged;
  }

  return {
    store,
    reset,
    findDataSource,
    createImportRun,
    finishImportRun,
    markDataSourceSuccess,
    recordHeartbeatAndCheckCancellation,
    recordImportError,
    loadMarketplaceIds,
    loadCategoryIds,
    resolveMerchantId,
    persistListing,
    insertPriceHistory,
    shouldRecordPriceHistorySnapshot,
  };
});

vi.mock("./repository", () => ({
  findDataSource: fakes.findDataSource,
  createImportRun: fakes.createImportRun,
  finishImportRun: fakes.finishImportRun,
  markDataSourceSuccess: fakes.markDataSourceSuccess,
  recordHeartbeatAndCheckCancellation: fakes.recordHeartbeatAndCheckCancellation,
  recordImportError: fakes.recordImportError,
  loadMarketplaceIds: fakes.loadMarketplaceIds,
  loadCategoryIds: fakes.loadCategoryIds,
  resolveMerchantId: fakes.resolveMerchantId,
  persistListing: fakes.persistListing,
  insertPriceHistory: fakes.insertPriceHistory,
  shouldRecordPriceHistorySnapshot: fakes.shouldRecordPriceHistorySnapshot,
}));

import { handOffDealWatchCandidates } from "@/watcher/handoff";
import type { NormalizedListing } from "./types";

beforeEach(() => {
  fakes.reset();
  vi.clearAllMocks();
});

/** The exact production-shaped fixture this task's own report uses. */
function websiteListing(overrides: Partial<NormalizedListing> = {}): NormalizedListing {
  return {
    marketplaceSlug: "senheng",
    externalProductId: "https://www.senheng.com.my/product/10kg-washer-dryer-hd100-a357s8/",
    title: "10kg Heat Pump Dryer",
    externalMerchantId: "senheng",
    merchantName: "Senheng",
    currentPrice: 2599,
    currency: "MYR",
    productUrl: "https://www.senheng.com.my/product/10kg-washer-dryer-hd100-a357s8/",
    originalPrice: 4999,
    stockStatus: "in_stock",
    ...overrides,
  };
}

describe("runIngestion via handOffDealWatchCandidates — dynamic web-crawl retailer, no static registry entry (production-diagnosis follow-up, Part 12)", () => {
  it("processed > 0: product created, listing created, opening price_history row stored", async () => {
    const result = await handOffDealWatchCandidates({ sourceSlug: "senheng-my" }, [websiteListing()]);

    expect(result?.processed).toBe(1);
    expect(result?.created).toBe(1);
    expect(result?.rejected).toBe(0);
    expect(fakes.store.products).toHaveLength(1);
    expect(fakes.store.listings).toHaveLength(1);
    expect(fakes.store.priceHistory).toHaveLength(1);
    expect(fakes.store.priceHistory[0]).toMatchObject({ price: 2599, originalPrice: 4999 });
  });
});

describe("Part 11/13 — same-listing identity across repeated observations (stable, deterministic, never random)", () => {
  it("a repeated identical observation updates the SAME listing — no duplicate product, no duplicate price_history row", async () => {
    await handOffDealWatchCandidates({ sourceSlug: "senheng-my" }, [websiteListing()]);
    const second = await handOffDealWatchCandidates({ sourceSlug: "senheng-my" }, [websiteListing()]);

    expect(second?.processed).toBe(1);
    expect(second?.updated).toBe(1);
    expect(second?.created).toBe(0);
    expect(fakes.store.products).toHaveLength(1);
    expect(fakes.store.listings).toHaveLength(1);
    // Same repeated price -> no duplicate price_history observation.
    expect(fakes.store.priceHistory).toHaveLength(1);
  });

  it("a genuine price change on the SAME listing appends a new price_history row, never a duplicate product/listing", async () => {
    await handOffDealWatchCandidates({ sourceSlug: "senheng-my" }, [websiteListing({ currentPrice: 2599, originalPrice: 4999 })]);
    await handOffDealWatchCandidates({ sourceSlug: "senheng-my" }, [websiteListing({ currentPrice: 2299, originalPrice: 4999 })]);

    expect(fakes.store.products).toHaveLength(1);
    expect(fakes.store.listings).toHaveLength(1);
    expect(fakes.store.priceHistory).toHaveLength(2);
    expect(fakes.store.priceHistory.map((row) => row.price)).toEqual([2599, 2299]);
    expect(fakes.store.listings[0].currentPrice).toBe(2299);
  });
});

describe("Part 16 (ingestion-orchestration boundary follow-up) — import_runs_one_inflight_per_source is still fully enforced for real batch/feed imports", () => {
  it("a real batch/feed adapter still opens an import_runs row via createImportRun() for every run", async () => {
    await handOffDealWatchCandidates({ sourceSlug: "senheng-my" }, [websiteListing()]);

    expect(fakes.createImportRun).toHaveBeenCalledTimes(1);
    expect(fakes.createImportRun).toHaveBeenCalledWith("source-1");
  });

  it("propagates the EXACT production unique-violation message as a clean 'failed' result, never processing any item — the watcher fix left this lock completely untouched", async () => {
    fakes.createImportRun.mockRejectedValueOnce(
      new Error('import run creation failed: duplicate key value violates unique constraint "import_runs_one_inflight_per_source"')
    );

    const result = await handOffDealWatchCandidates({ sourceSlug: "senheng-my" }, [websiteListing()]);

    expect(result).toMatchObject({
      runId: null,
      status: "failed",
      received: 0,
      processed: 0,
      created: 0,
      updated: 0,
    });
    expect(result?.errors).toEqual([
      {
        index: null,
        externalReference: "senheng-my",
        code: "run_failed",
        message: 'import run creation failed: duplicate key value violates unique constraint "import_runs_one_inflight_per_source"',
      },
    ]);
    // Never even reached adapter.load()/persistListing() — a genuinely
    // concurrent second run for the SAME source must not write anything.
    expect(fakes.store.products).toHaveLength(0);
    expect(fakes.store.listings).toHaveLength(0);

    // The lock is per-attempt, not permanently poisoned: the very next call
    // (the constraint having since cleared, e.g. the earlier run finished)
    // succeeds normally again.
    const retried = await handOffDealWatchCandidates({ sourceSlug: "senheng-my" }, [websiteListing()]);

    expect(retried?.status).toBe("succeeded");
    expect(retried?.created).toBe(1);
  });
});
