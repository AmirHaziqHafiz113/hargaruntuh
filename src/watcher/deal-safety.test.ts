import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Dedicated deal-safety regression suite for the continuous watcher (task
 * item 15 "DEAL SAFETY" section; extended Step 1) — deliberately separate
 * from the feature-behavior test files, so these invariants are easy to
 * find and never accidentally deleted alongside a feature refactor.
 *
 * Step 1: DealVerifier now gates candidate creation (src/deals/website-
 * candidate.ts) instead of the old no-op DealJudge gating handoff alone —
 * mocked here at that boundary (like process-watch-target.test.ts) so
 * these tests never touch real Supabase, while still exercising the REAL
 * runDealWatchCheck -> processOneWatchTarget orchestration.
 */

const {
  loadWatchTargetsMock,
  checkDealWatchPageMock,
  inspectCandidateProductPageMock,
  handOffDealWatchCandidatesMock,
  runIngestionMock,
  loadDealHubProductRecheckCandidatesMock,
  createVerifiedWebsiteDealCandidateMock,
  expireNonQualifyingWebsiteDealMock,
  loadKnownListingPricesMock,
} = vi.hoisted(() => ({
  loadWatchTargetsMock: vi.fn(),
  checkDealWatchPageMock: vi.fn(),
  inspectCandidateProductPageMock: vi.fn(),
  handOffDealWatchCandidatesMock: vi.fn(),
  runIngestionMock: vi.fn(),
  loadDealHubProductRecheckCandidatesMock: vi.fn(),
  createVerifiedWebsiteDealCandidateMock: vi.fn(),
  expireNonQualifyingWebsiteDealMock: vi.fn(),
  loadKnownListingPricesMock: vi.fn(),
}));

vi.mock("./watch-page-repository", () => ({ loadWatchTargets: loadWatchTargetsMock }));
vi.mock("./check-deal-watch-page", () => ({ checkDealWatchPage: checkDealWatchPageMock }));
vi.mock("./inspect-candidate", () => ({ inspectCandidateProductPage: inspectCandidateProductPageMock }));
vi.mock("./handoff", () => ({ handOffDealWatchCandidates: handOffDealWatchCandidatesMock }));
vi.mock("@/ingestion", () => ({ runIngestion: runIngestionMock }));
vi.mock("./periodic-recheck-repository", () => ({
  loadDealHubProductRecheckCandidates: loadDealHubProductRecheckCandidatesMock,
  markProductPageObserved: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/deals/website-candidate", () => ({
  createVerifiedWebsiteDealCandidate: createVerifiedWebsiteDealCandidateMock,
  expireNonQualifyingWebsiteDeal: expireNonQualifyingWebsiteDealMock,
}));
vi.mock("./known-listing-prices", () => ({ loadKnownListingPrices: loadKnownListingPricesMock }));

import { passesCheapDealFilter } from "./deal-filter";
import { runDealWatchCheck } from "./run-deal-watch-check";
import type { DealVerifier } from "@/ai/deal-verifier/types";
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
const FAKE_VERIFIER = { verify: vi.fn() } as unknown as DealVerifier;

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
  loadKnownListingPricesMock.mockResolvedValue(new Map());
  expireNonQualifyingWebsiteDealMock.mockResolvedValue("no_deal");
  createVerifiedWebsiteDealCandidateMock.mockResolvedValue({ status: "candidate_upserted", dealId: "deal-1", eventType: "NEW_DEAL" });
});

describe("deal safety — retailer reference price alone still cannot activate a deal (task item 10/15)", () => {
  it("passesCheapDealFilter has no concept of deals.status — it can only ever report a discount SIGNAL, never a qualification decision", () => {
    const result = passesCheapDealFilter({ currentPrice: 1499, referencePrice: 1999 });

    expect(result).not.toHaveProperty("status");
    expect(result).not.toHaveProperty("active");
    expect(result).not.toHaveProperty("activated");
    expect(Object.keys(result).sort()).toEqual(["discountPercent", "evidenceType", "facts", "passes", "reason", "savingsAmount"]);
  });

  it("a qualifying candidate is only EVER handed to createVerifiedWebsiteDealCandidate — the watcher itself never writes to deals/listings/price_history directly", async () => {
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

    await runDealWatchCheck(CONTEXT, { verifier: FAKE_VERIFIER });

    expect(createVerifiedWebsiteDealCandidateMock).toHaveBeenCalledTimes(1);
    // The watcher's own modules never call handOffDealWatchCandidates
    // directly anymore — that call now lives INSIDE
    // createVerifiedWebsiteDealCandidate (mocked here), reached only after
    // a real DealVerifier VERIFIED verdict.
    expect(handOffDealWatchCandidatesMock).not.toHaveBeenCalled();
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
  it("run-deal-watch-check.ts, process-watch-target.ts, and handoff.ts never import anything from src/social", async () => {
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

describe("deal safety — watcher core modules never import the deals repository directly (Step 1 structural boundary)", () => {
  it("process-watch-target.ts/run-deal-watch-check.ts/handoff.ts never import @/deals/repository or @/deals/website-repository — only @/deals/website-candidate, the one recognized deterministic entry point", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");

    for (const file of ["run-deal-watch-check.ts", "process-watch-target.ts", "handoff.ts"]) {
      const source = readFileSync(join(__dirname, file), "utf8");

      expect(source).not.toMatch(/@\/deals\/repository|@\/deals\/website-repository|supabaseAdmin/);
    }
  });
});

describe("deal safety — removed products never fabricate an observation (task item 11/15)", () => {
  it("a removed product URL is reported informationally, but nothing is fetched/ingested/verified for it", async () => {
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

    const summary = await runDealWatchCheck(CONTEXT, { verifier: FAKE_VERIFIER });

    // A removal alone produces no inspection, no candidate, no handoff —
    // there is no code path here that could write a price=0 observation,
    // set out_of_stock, or expire a deal, because removedUrls never feeds
    // inspectCandidateProductPage/createVerifiedWebsiteDealCandidate at all.
    expect(inspectCandidateProductPageMock).not.toHaveBeenCalled();
    expect(createVerifiedWebsiteDealCandidateMock).not.toHaveBeenCalled();
    expect(summary.dealCandidatesCreated).toBe(0);
  });
});
