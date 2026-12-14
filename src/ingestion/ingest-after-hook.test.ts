import { beforeEach, describe, expect, it, vi } from "vitest";

const repo = vi.hoisted(() => ({
  findDataSource: vi.fn(),
  createImportRun: vi.fn(),
  finishImportRun: vi.fn(),
  markDataSourceSuccess: vi.fn(),
  recordHeartbeatAndCheckCancellation: vi.fn(),
  recordImportError: vi.fn(),
  loadMarketplaceIds: vi.fn(),
  loadCategoryIds: vi.fn(),
  resolveMerchantId: vi.fn(),
  persistListing: vi.fn(),
  insertPriceHistory: vi.fn(),
  shouldRecordPriceHistorySnapshot: vi.fn(),
}));

vi.mock("./repository", () => repo);
vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: {} }));

import { runIngestion } from "./ingest";
import type { IngestionAdapter, NormalizedListing } from "./types";

function listing(id: string, overrides: Partial<NormalizedListing> = {}): NormalizedListing {
  return {
    marketplaceSlug: "shopee",
    externalProductId: id,
    title: `Item ${id}`,
    externalMerchantId: "shop-1",
    merchantName: "Shop",
    currentPrice: 10,
    currency: "MYR",
    productUrl: `https://shopee.com.my/i.1.${id}`,
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  repo.findDataSource.mockResolvedValue({ id: "source-1", slug: "shopee-my", isActive: true });
  repo.createImportRun.mockResolvedValue("run-1");
  repo.finishImportRun.mockResolvedValue(true);
  repo.markDataSourceSuccess.mockResolvedValue(undefined);
  repo.recordHeartbeatAndCheckCancellation.mockResolvedValue({ outcome: "ok", cancellationRequested: false });
  repo.recordImportError.mockResolvedValue(true);
  repo.loadMarketplaceIds.mockResolvedValue(new Map([["shopee", "mp-1"]]));
  repo.loadCategoryIds.mockResolvedValue(new Map());
  repo.resolveMerchantId.mockResolvedValue("merchant-1");
  repo.persistListing.mockImplementation(async (l: { externalProductId: string }) => ({ listingId: `listing-${l.externalProductId}`, created: true, priceChanged: true }));
  repo.insertPriceHistory.mockResolvedValue(undefined);
  repo.shouldRecordPriceHistorySnapshot.mockResolvedValue(true);
});

function adapterWithHook(afterIngestion: IngestionAdapter["afterIngestion"], items: string[] = ["1", "2"]): IngestionAdapter {
  return {
    sourceSlug: "shopee-my",
    load: async () => items,
    normalize: (raw) => listing(String(raw)),
    afterIngestion,
  };
}

describe("runIngestion — optional adapter.afterIngestion hook", () => {
  it("calls the hook once, after the run is finalized, with exactly the persisted items", async () => {
    const hook = vi.fn(async () => {
      expect(repo.finishImportRun).toHaveBeenCalled();
    });

    const result = await runIngestion(adapterWithHook(hook));

    expect(result.status).toBe("succeeded");
    expect(hook).toHaveBeenCalledTimes(1);
    expect(hook).toHaveBeenCalledWith(
      [
        { raw: "1", listingId: "listing-1", created: true, priceChanged: true },
        { raw: "2", listingId: "listing-2", created: true, priceChanged: true },
      ],
      expect.objectContaining({ runId: "run-1" })
    );
  });

  it("does not hand over items that were rejected (e.g. failed validation)", async () => {
    const hook = vi.fn(async () => undefined);
    const adapter: IngestionAdapter = {
      ...adapterWithHook(hook),
      normalize: (raw) => (raw === "2" ? listing("2", { currentPrice: -1 }) : listing(String(raw))),
    };

    await runIngestion(adapter);

    expect(hook).toHaveBeenCalledWith([expect.objectContaining({ raw: "1" })], expect.any(Object));
  });

  it("a hook failure never fails the import", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    const result = await runIngestion(adapterWithHook(async () => { throw new Error("boom"); }));

    expect(result.status).toBe("succeeded");
  });

  it("is not called when the run did not succeed", async () => {
    const hook = vi.fn(async () => undefined);

    repo.finishImportRun.mockResolvedValue(false);
    await runIngestion(adapterWithHook(hook));
    expect(hook).not.toHaveBeenCalled();
  });

  it("IS called with an empty list when nothing was persisted, so the hook can record 'no candidates'", async () => {
    const hook = vi.fn(async () => undefined);

    await runIngestion(adapterWithHook(hook, []));

    expect(hook).toHaveBeenCalledTimes(1);
    expect(hook).toHaveBeenCalledWith([], expect.any(Object));
  });

  it("hands the hook the finished run's id, source id and slug", async () => {
    const hook = vi.fn(async () => undefined);

    await runIngestion(adapterWithHook(hook));

    expect(hook).toHaveBeenCalledWith(expect.any(Array), { runId: "run-1", sourceId: "source-1", sourceSlug: "shopee-my", runMetadata: {} });
  });

  it("an observability write that throws inside the Apify post-ingestion step never fails the import", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(console, "log").mockImplementation(() => undefined);

    const { runApifyPostIngestion } = await import("@/shopee/apify-post-ingestion");
    const adapter = adapterWithHook(async (persistedItems, context) => {
      await runApifyPostIngestion(persistedItems, context, {
        verifyFn: vi.fn().mockResolvedValue({ persisted: 0, eligible: 0, verified: 0, strongDeals: 0, stoppedEarly: false, deferredForBudget: 0, deferredMidRun: 0, failedPrefilter: 0, skippedUnchangedPrice: 0, attempted: 0, failed: 0, outcomes: [], budgetUsed: 0, budgetLimit: 0 }),
        recordOutcome: vi.fn().mockRejectedValue(new Error("metadata write failed")),
      });
    });

    const result = await runIngestion(adapter);

    expect(result.status).toBe("succeeded");
    expect(repo.finishImportRun).toHaveBeenCalledTimes(1);
  });

  it("adapters without the hook behave exactly as before", async () => {
    const result = await runIngestion({ sourceSlug: "shopee-my", load: async () => ["1"], normalize: (raw) => listing(String(raw)) });

    expect(result).toMatchObject({ status: "succeeded", processed: 1, created: 1 });
  });
});
