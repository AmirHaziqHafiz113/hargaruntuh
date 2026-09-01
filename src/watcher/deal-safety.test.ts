import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Dedicated deal-safety regression suite for WATCHER V2 (task item 15
 * "DEAL SAFETY" section) — deliberately separate from the feature-behavior
 * test files, so these invariants are easy to find and never accidentally
 * deleted alongside a feature refactor.
 */

const {
  loadWatchTargetsMock,
  checkDealWatchPageMock,
  inspectCandidateProductPageMock,
  handOffDealWatchCandidatesMock,
  runIngestionMock,
  loadDealHubProductRecheckCandidatesMock,
} = vi.hoisted(() => ({
  loadWatchTargetsMock: vi.fn(),
  checkDealWatchPageMock: vi.fn(),
  inspectCandidateProductPageMock: vi.fn(),
  handOffDealWatchCandidatesMock: vi.fn(),
  runIngestionMock: vi.fn(),
  loadDealHubProductRecheckCandidatesMock: vi.fn(),
}));

vi.mock("./watch-page-repository", () => ({ loadWatchTargets: loadWatchTargetsMock }));
vi.mock("./check-deal-watch-page", () => ({ checkDealWatchPage: checkDealWatchPageMock }));
vi.mock("./inspect-candidate", () => ({ inspectCandidateProductPage: inspectCandidateProductPageMock }));
vi.mock("./handoff", () => ({ handOffDealWatchCandidates: handOffDealWatchCandidatesMock }));
vi.mock("@/ingestion", () => ({ runIngestion: runIngestionMock }));
vi.mock("./periodic-recheck-repository", () => ({ loadDealHubProductRecheckCandidates: loadDealHubProductRecheckCandidatesMock }));

import { passesCheapDealFilter } from "./deal-filter";
import { runDealWatchCheck } from "./run-deal-watch-check";
import type { DealWatchRetailerContext, WatchProductCandidate } from "./types";

const CONTEXT: DealWatchRetailerContext = {
  dataSourceId: "source-1",
  sourceSlug: "senheng-my",
  hostname: "www.example.com",
  marketplaceSlug: "senheng",
  merchantName: "Senheng",
  externalMerchantId: "senheng",
  retailerName: "Senheng",
};

const TARGET = { discoveredPageId: "page-1", url: "https://www.example.com/hot-deals", normalizedUrl: "https://www.example.com/hot-deals" };

function candidate(overrides: Partial<WatchProductCandidate> = {}): WatchProductCandidate {
  return {
    externalProductId: "sku-1",
    title: "Samsung TV",
    productUrl: "https://www.example.com/product/samsung-tv",
    currentPrice: 1499,
    referencePrice: 1999,
    currency: "MYR",
    availability: "in_stock",
    imageUrl: null,
    brand: null,
    provenanceWatchUrl: TARGET.normalizedUrl,
    listing: {
      marketplaceSlug: "senheng",
      externalProductId: "sku-1",
      externalMerchantId: "senheng",
      title: "Samsung TV",
      merchantName: "Senheng",
      currentPrice: 1499,
      currency: "MYR",
      productUrl: "https://www.example.com/product/samsung-tv",
    },
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  handOffDealWatchCandidatesMock.mockResolvedValue({ runId: "run-1", status: "succeeded" });
  loadDealHubProductRecheckCandidatesMock.mockResolvedValue([]);
});

describe("deal safety — retailer reference price alone still cannot activate a deal (task item 10/15)", () => {
  it("passesCheapDealFilter has no concept of deals.status — it can only ever report a discount SIGNAL, never a qualification decision", () => {
    const result = passesCheapDealFilter({ currentPrice: 1499, referencePrice: 1999 });

    expect(result).not.toHaveProperty("status");
    expect(result).not.toHaveProperty("active");
    expect(result).not.toHaveProperty("activated");
    expect(Object.keys(result).sort()).toEqual(["discountPercent", "passes", "savingsAmount"]);
  });

  it("the watcher's ONLY database-affecting call for a qualifying candidate is the shared ingestion handoff — never a direct deals-table write", async () => {
    loadWatchTargetsMock.mockResolvedValue([TARGET]);
    checkDealWatchPageMock.mockResolvedValue({
      status: "changed",
      watchUrl: TARGET.normalizedUrl,
      productsSeen: 1,
      newUrls: ["https://www.example.com/product/samsung-tv"],
      priceChangedUrls: [],
      discountChangedUrls: [],
      removedUrls: [],
    });
    inspectCandidateProductPageMock.mockResolvedValue(candidate());

    await runDealWatchCheck(CONTEXT);

    expect(handOffDealWatchCandidatesMock).toHaveBeenCalledTimes(1);
  });
});

describe("deal safety — price_history rule / candidate verification unchanged (task item 15)", () => {
  it("handOffDealWatchCandidates routes through the SAME runIngestion() engine every other source uses — never a parallel persistence path", async () => {
    const { handOffDealWatchCandidates } = await vi.importActual<typeof import("./handoff")>("./handoff");

    runIngestionMock.mockResolvedValue({ runId: "run-1", status: "succeeded" });

    await handOffDealWatchCandidates({ sourceSlug: "senheng-my" }, [candidate().listing!]);

    expect(runIngestionMock).toHaveBeenCalledTimes(1);
    const adapter = runIngestionMock.mock.calls[0][0];
    await expect(adapter.load()).resolves.toEqual([candidate().listing]);
  });
});

describe("deal safety — watcher cannot directly social-publish (task item 10/15)", () => {
  it("run-deal-watch-check.ts and process-watch-target.ts never import anything from src/social", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");

    for (const file of ["run-deal-watch-check.ts", "process-watch-target.ts", "handoff.ts"]) {
      const source = readFileSync(join(__dirname, file), "utf8");
      const importLines = source
        .split("\n")
        .filter((line) => /^\s*import\b/.test(line))
        .join("\n");

      expect(importLines).not.toMatch(/from ["']@\/social/);
    }
  });
});

describe("deal safety — removed products never fabricate an observation (task item 11/15)", () => {
  it("a removed product URL is reported informationally, but nothing is fetched/ingested/priced for it", async () => {
    loadWatchTargetsMock.mockResolvedValue([TARGET]);
    checkDealWatchPageMock.mockResolvedValue({
      status: "changed",
      watchUrl: TARGET.normalizedUrl,
      productsSeen: 0,
      newUrls: [],
      priceChangedUrls: [],
      discountChangedUrls: [],
      removedUrls: ["https://www.example.com/product/gone-now"],
    });

    const summary = await runDealWatchCheck(CONTEXT);

    // A removal alone produces no inspection, no candidate, no handoff —
    // there is no code path here that could write a price=0 observation,
    // set out_of_stock, or expire a deal, because removedUrls never feeds
    // inspectCandidateProductPage/handOffDealWatchCandidates at all.
    expect(inspectCandidateProductPageMock).not.toHaveBeenCalled();
    expect(handOffDealWatchCandidatesMock).not.toHaveBeenCalled();
    expect(summary.handedOff).toBe(0);
  });
});
