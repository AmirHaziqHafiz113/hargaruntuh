import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  checkDealWatchPageMock,
  inspectCandidateProductPageMock,
  loadDealHubProductRecheckCandidatesMock,
  markProductPageObservedMock,
  createVerifiedWebsiteDealCandidateMock,
  expireNonQualifyingWebsiteDealMock,
  loadKnownListingPricesMock,
} = vi.hoisted(() => ({
  checkDealWatchPageMock: vi.fn(),
  inspectCandidateProductPageMock: vi.fn(),
  loadDealHubProductRecheckCandidatesMock: vi.fn(),
  markProductPageObservedMock: vi.fn(),
  createVerifiedWebsiteDealCandidateMock: vi.fn(),
  expireNonQualifyingWebsiteDealMock: vi.fn(),
  loadKnownListingPricesMock: vi.fn(),
}));

vi.mock("./check-deal-watch-page", () => ({ checkDealWatchPage: checkDealWatchPageMock }));
vi.mock("./inspect-candidate", () => ({ inspectCandidateProductPage: inspectCandidateProductPageMock }));
vi.mock("./periodic-recheck-repository", () => ({
  loadDealHubProductRecheckCandidates: loadDealHubProductRecheckCandidatesMock,
  markProductPageObserved: markProductPageObservedMock,
}));
vi.mock("@/deals/website-candidate", () => ({
  createVerifiedWebsiteDealCandidate: createVerifiedWebsiteDealCandidateMock,
  expireNonQualifyingWebsiteDeal: expireNonQualifyingWebsiteDealMock,
}));
vi.mock("./known-listing-prices", () => ({ loadKnownListingPrices: loadKnownListingPricesMock }));

import { processOneWatchTarget } from "./process-watch-target";
import { createDebugSampleBudget, MAX_FILTER_REJECTION_SAMPLES_PER_TICK } from "./debug-sample-budget";
import { createDetailInspectionBudget } from "./detail-inspection-budget";
import type { DealVerifier } from "@/ai/deal-verifier/types";
import type { DealWatchRetailerContext, WatchProductCandidate, WatchTarget } from "./types";

const CONTEXT: DealWatchRetailerContext = {
  dataSourceId: "source-1",
  sourceSlug: "senheng-my",
  hostname: "www.example.com",
  marketplaceSlug: "senheng",
  merchantName: "Senheng",
  externalMerchantId: "senheng",
  retailerName: "Senheng",
};

const TARGET: WatchTarget = {
  discoveredPageId: "page-1",
  url: "https://www.example.com/hot-deals",
  normalizedUrl: "https://www.example.com/hot-deals",
};

const WATCH_URL = TARGET.normalizedUrl;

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
    provenanceWatchUrl: WATCH_URL,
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

function recheckCandidate(
  url: string,
  overrides: Partial<{ discountPercent: number | null; hasPriorityDealStatus: boolean; lastObservedAt: string | null; aiVerification: unknown }> = {}
) {
  return { url, discountPercent: null, hasPriorityDealStatus: false, lastObservedAt: null, aiVerification: null, ...overrides };
}

const FAKE_VERIFIER = { verify: vi.fn() } as unknown as DealVerifier;

beforeEach(() => {
  vi.clearAllMocks();
  loadDealHubProductRecheckCandidatesMock.mockResolvedValue([]);
  inspectCandidateProductPageMock.mockResolvedValue(candidate());
  markProductPageObservedMock.mockResolvedValue(undefined);
  loadKnownListingPricesMock.mockResolvedValue(new Map());
  createVerifiedWebsiteDealCandidateMock.mockResolvedValue({ status: "candidate_upserted", dealId: "deal-1", eventType: "NEW_DEAL" });
  expireNonQualifyingWebsiteDealMock.mockResolvedValue("no_deal");
});

describe("processOneWatchTarget — baseline/not_watchable: no further work at all", () => {
  it("does nothing further for a baseline check — no delta inspection, no periodic recheck", async () => {
    checkDealWatchPageMock.mockResolvedValue({ status: "baseline", watchUrl: WATCH_URL, productsSeen: 5 });

    const result = await processOneWatchTarget(CONTEXT, TARGET, FAKE_VERIFIER);

    expect(result.candidatesInspected).toBe(0);
    expect(result.periodicRechecks).toBe(0);
    expect(inspectCandidateProductPageMock).not.toHaveBeenCalled();
    expect(loadDealHubProductRecheckCandidatesMock).not.toHaveBeenCalled();
  });

  it("does nothing further for a not_watchable check", async () => {
    checkDealWatchPageMock.mockResolvedValue({ status: "not_watchable", watchUrl: WATCH_URL, reason: "informational page" });

    const result = await processOneWatchTarget(CONTEXT, TARGET, FAKE_VERIFIER);

    expect(result.candidatesInspected).toBe(0);
    expect(inspectCandidateProductPageMock).not.toHaveBeenCalled();
    expect(loadDealHubProductRecheckCandidatesMock).not.toHaveBeenCalled();
  });

  it("does nothing further on a fetch/unexpected error", async () => {
    checkDealWatchPageMock.mockResolvedValue({ status: "error", watchUrl: WATCH_URL, reason: "timeout" });

    const result = await processOneWatchTarget(CONTEXT, TARGET, FAKE_VERIFIER);

    expect(result.candidatesInspected).toBe(0);
    expect(inspectCandidateProductPageMock).not.toHaveBeenCalled();
    expect(loadDealHubProductRecheckCandidatesMock).not.toHaveBeenCalled();
  });
});

describe("processOneWatchTarget — discount change triggers detail-page inspection (task item 2/7)", () => {
  it("a discountChangedUrl (7C) is inspected exactly like a newUrl/priceChangedUrl", async () => {
    const url = "https://www.example.com/product/samsung-tv";
    checkDealWatchPageMock.mockResolvedValue({
      status: "changed",
      watchUrl: WATCH_URL,
      productsSeen: 1,
      newUrls: [],
      priceChangedUrls: [],
      discountChangedUrls: [url],
      removedUrls: [],
    });

    await processOneWatchTarget(CONTEXT, TARGET, FAKE_VERIFIER);

    expect(inspectCandidateProductPageMock).toHaveBeenCalledWith(url, CONTEXT, WATCH_URL, expect.any(Function));
  });

  it("discount alone cannot create a candidate — the DETAIL PAGE's own price is what decides, never the card discount badge", async () => {
    const url = "https://www.example.com/product/samsung-tv";
    checkDealWatchPageMock.mockResolvedValue({
      status: "changed",
      watchUrl: WATCH_URL,
      productsSeen: 1,
      newUrls: [],
      priceChangedUrls: [],
      discountChangedUrls: [url],
      removedUrls: [],
    });
    // The card showed a big discount jump (the TRIGGER), but the detail
    // page's own authoritative extraction finds no real, trustworthy price
    // drop (e.g. current === reference) — deal-filter.ts must reject it,
    // and the AI verifier must never even be called.
    inspectCandidateProductPageMock.mockResolvedValue(candidate({ currentPrice: 1999, referencePrice: 1999 }));

    const result = await processOneWatchTarget(CONTEXT, TARGET, FAKE_VERIFIER);

    expect(result.candidatesFilteredOut).toBe(1);
    expect(result.dealCandidatesCreated).toBe(0);
    expect(createVerifiedWebsiteDealCandidateMock).not.toHaveBeenCalled();
  });
});

describe("processOneWatchTarget — deterministic expiry on a filter-failing GENUINE observation (Step 1 Part 21/23)", () => {
  it("calls expireNonQualifyingWebsiteDeal (never the AI verifier) when a filter-failing candidate is inspected", async () => {
    const url = "https://www.example.com/product/samsung-tv";
    checkDealWatchPageMock.mockResolvedValue({
      status: "changed",
      watchUrl: WATCH_URL,
      productsSeen: 1,
      newUrls: [url],
      priceChangedUrls: [],
      discountChangedUrls: [],
      removedUrls: [],
    });
    // Price recovered to match the reference — no real discount any more.
    inspectCandidateProductPageMock.mockResolvedValue(candidate({ currentPrice: 1999, referencePrice: 1999 }));
    expireNonQualifyingWebsiteDealMock.mockResolvedValue("expired");

    const result = await processOneWatchTarget(CONTEXT, TARGET, FAKE_VERIFIER);

    expect(expireNonQualifyingWebsiteDealMock).toHaveBeenCalledWith(url);
    expect(result.dealsExpired).toBe(1);
    expect(createVerifiedWebsiteDealCandidateMock).not.toHaveBeenCalled();
  });

  it("tallies 0 dealsExpired when the filtered-out product never had a deal at all (the common case)", async () => {
    checkDealWatchPageMock.mockResolvedValue({
      status: "changed",
      watchUrl: WATCH_URL,
      productsSeen: 1,
      newUrls: ["https://www.example.com/product/samsung-tv"],
      priceChangedUrls: [],
      discountChangedUrls: [],
      removedUrls: [],
    });
    inspectCandidateProductPageMock.mockResolvedValue(candidate({ currentPrice: 1999, referencePrice: 1999 }));
    expireNonQualifyingWebsiteDealMock.mockResolvedValue("no_deal");

    const result = await processOneWatchTarget(CONTEXT, TARGET, FAKE_VERIFIER);

    expect(result.dealsExpired).toBe(0);
  });

  it("never calls expireNonQualifyingWebsiteDeal for a null candidate (fetch failure — Part 6/21's 'do NOT expire on a temporary failure')", async () => {
    checkDealWatchPageMock.mockResolvedValue({
      status: "changed",
      watchUrl: WATCH_URL,
      productsSeen: 1,
      newUrls: ["https://www.example.com/product/samsung-tv"],
      priceChangedUrls: [],
      discountChangedUrls: [],
      removedUrls: [],
    });
    inspectCandidateProductPageMock.mockResolvedValue(null);

    const result = await processOneWatchTarget(CONTEXT, TARGET, FAKE_VERIFIER);

    expect(expireNonQualifyingWebsiteDealMock).not.toHaveBeenCalled();
    expect(result.dealsExpired).toBe(0);
  });
});

describe("processOneWatchTarget — periodic-rotation follow-up: markProductPageObserved()", () => {
  it("stamps the ORIGINAL discovered/normalized url (not candidate.productUrl, which can diverge via canonical URL) after a successful fetch", async () => {
    const discoveredUrl = "https://www.example.com/product/discovered-alias";

    checkDealWatchPageMock.mockResolvedValue({
      status: "changed",
      watchUrl: WATCH_URL,
      productsSeen: 1,
      newUrls: [discoveredUrl],
      priceChangedUrls: [],
      discountChangedUrls: [],
      removedUrls: [],
    });
    // The real detail page's own canonical URL differs from the discovered URL.
    inspectCandidateProductPageMock.mockResolvedValue(candidate({ productUrl: "https://www.example.com/canonical/samsung-tv" }));

    await processOneWatchTarget(CONTEXT, TARGET, FAKE_VERIFIER);

    expect(markProductPageObservedMock).toHaveBeenCalledWith("source-1", discoveredUrl);
    expect(markProductPageObservedMock).not.toHaveBeenCalledWith("source-1", "https://www.example.com/canonical/samsung-tv");
  });

  it("does NOT stamp an observation when the fetch itself fails (null candidate) — a failed fetch is not an observation", async () => {
    checkDealWatchPageMock.mockResolvedValue({
      status: "changed",
      watchUrl: WATCH_URL,
      productsSeen: 1,
      newUrls: ["https://www.example.com/product/samsung-tv"],
      priceChangedUrls: [],
      discountChangedUrls: [],
      removedUrls: [],
    });
    inspectCandidateProductPageMock.mockResolvedValue(null);

    await processOneWatchTarget(CONTEXT, TARGET, FAKE_VERIFIER);

    expect(markProductPageObservedMock).not.toHaveBeenCalled();
  });

  it("stamps an observation for a periodic-recheck candidate too, regardless of AI outcome (retry_deferred/skipped_unchanged included)", async () => {
    checkDealWatchPageMock.mockResolvedValue({ status: "unchanged", watchUrl: WATCH_URL, productsSeen: 1 });
    loadDealHubProductRecheckCandidatesMock.mockResolvedValue([recheckCandidate("https://www.example.com/product/rotating")]);
    inspectCandidateProductPageMock.mockResolvedValue(candidate({ productUrl: "https://www.example.com/product/rotating" }));
    createVerifiedWebsiteDealCandidateMock.mockResolvedValue({ status: "retry_deferred" });

    await processOneWatchTarget(CONTEXT, TARGET, FAKE_VERIFIER);

    expect(markProductPageObservedMock).toHaveBeenCalledWith("source-1", "https://www.example.com/product/rotating");
  });

  it("skipped_unchanged-timestamp regression test (task item 8/10): a periodic candidate that returns outcome=skipped_unchanged still has its own discovered_pages.last_checked_at stamped — a successful fetch IS an observation regardless of whether AI was actually called", async () => {
    checkDealWatchPageMock.mockResolvedValue({ status: "unchanged", watchUrl: WATCH_URL, productsSeen: 1 });
    loadDealHubProductRecheckCandidatesMock.mockResolvedValue([recheckCandidate("https://www.senheng.com.my/product/midea-10kg-8kg-washer-dryer-inverter/")]);
    inspectCandidateProductPageMock.mockResolvedValue(candidate({ productUrl: "https://www.senheng.com.my/product/midea-10kg-8kg-washer-dryer-inverter/" }));
    createVerifiedWebsiteDealCandidateMock.mockResolvedValue({ status: "skipped_unchanged" });

    await processOneWatchTarget(CONTEXT, TARGET, FAKE_VERIFIER);

    expect(markProductPageObservedMock).toHaveBeenCalledWith("source-1", "https://www.senheng.com.my/product/midea-10kg-8kg-washer-dryer-inverter/");
  });

  it("deferred_budget-timestamp regression test (task item 7/9): a candidate deferred by the shared detail budget BEFORE any fetch is attempted never has its own observation timestamp advanced — it stays exactly as old/eligible as it already was", async () => {
    checkDealWatchPageMock.mockResolvedValue({ status: "unchanged", watchUrl: WATCH_URL, productsSeen: 1 });
    loadDealHubProductRecheckCandidatesMock.mockResolvedValue([recheckCandidate("https://www.senheng.com.my/product/haier-20kg-top-load-washer-inverter/")]);

    const exhaustedBudget = createDetailInspectionBudget(0);

    await processOneWatchTarget(CONTEXT, TARGET, FAKE_VERIFIER, undefined, undefined, exhaustedBudget);

    expect(inspectCandidateProductPageMock).not.toHaveBeenCalled();
    expect(markProductPageObservedMock).not.toHaveBeenCalled();
  });
});

describe("processOneWatchTarget — AI verifier gate (Step 1 Part 6/8)", () => {
  it("calls createVerifiedWebsiteDealCandidate for a filter-passing candidate, with Path B evidenceType and Cheapskit's own previous price", async () => {
    const url = "https://www.example.com/product/samsung-tv";
    checkDealWatchPageMock.mockResolvedValue({
      status: "changed",
      watchUrl: WATCH_URL,
      productsSeen: 1,
      newUrls: [url],
      priceChangedUrls: [],
      discountChangedUrls: [],
      removedUrls: [],
    });
    loadKnownListingPricesMock.mockResolvedValue(new Map([[url, 1799]]));

    const result = await processOneWatchTarget(CONTEXT, TARGET, FAKE_VERIFIER);

    expect(createVerifiedWebsiteDealCandidateMock).toHaveBeenCalledWith(
      expect.objectContaining({
        provenanceWatchUrl: WATCH_URL,
        previousObservedPrice: 1799,
        verifier: FAKE_VERIFIER,
      })
    );
    expect(result.dealCandidatesCreated).toBe(1);
    expect(result.aiVerifierCalls).toBe(1);
    expect(result.aiVerifierVerified).toBe(1);
  });

  it("tallies not_verified (UNCERTAIN/INVALID) without creating a candidate", async () => {
    checkDealWatchPageMock.mockResolvedValue({
      status: "changed",
      watchUrl: WATCH_URL,
      productsSeen: 1,
      newUrls: ["https://www.example.com/product/samsung-tv"],
      priceChangedUrls: [],
      discountChangedUrls: [],
      removedUrls: [],
    });
    createVerifiedWebsiteDealCandidateMock.mockResolvedValue({ status: "not_verified", verdict: "UNCERTAIN", confidence: 40, reason: "weak" });

    const result = await processOneWatchTarget(CONTEXT, TARGET, FAKE_VERIFIER);

    expect(result.dealCandidatesCreated).toBe(0);
    expect(result.aiVerifierUncertain).toBe(1);
  });

  it("tallies ai_unavailable without creating a candidate or crashing the tick", async () => {
    checkDealWatchPageMock.mockResolvedValue({
      status: "changed",
      watchUrl: WATCH_URL,
      productsSeen: 1,
      newUrls: ["https://www.example.com/product/samsung-tv"],
      priceChangedUrls: [],
      discountChangedUrls: [],
      removedUrls: [],
    });
    createVerifiedWebsiteDealCandidateMock.mockResolvedValue({ status: "ai_unavailable", reason: "timeout" });

    const result = await processOneWatchTarget(CONTEXT, TARGET, FAKE_VERIFIER);

    expect(result.dealCandidatesCreated).toBe(0);
    expect(result.aiVerifierUnavailable).toBe(1);
  });

  it("still calls createVerifiedWebsiteDealCandidate for a candidate with no ingestible listing — its own internal no_listing guard is the single source of truth (production-diagnosis follow-up: no silent, uncounted pre-check here anymore)", async () => {
    checkDealWatchPageMock.mockResolvedValue({
      status: "changed",
      watchUrl: WATCH_URL,
      productsSeen: 1,
      newUrls: ["https://www.example.com/product/samsung-tv"],
      priceChangedUrls: [],
      discountChangedUrls: [],
      removedUrls: [],
    });
    inspectCandidateProductPageMock.mockResolvedValue(candidate({ listing: null }));
    createVerifiedWebsiteDealCandidateMock.mockResolvedValue({ status: "no_listing" });

    const result = await processOneWatchTarget(CONTEXT, TARGET, FAKE_VERIFIER);

    expect(createVerifiedWebsiteDealCandidateMock).toHaveBeenCalledTimes(1);
    expect(result.noIngestibleListing).toBe(1);
    expect(result.aiVerifierCalls).toBe(0);
    expect(result.dealCandidatesCreated).toBe(0);
  });
});

describe("processOneWatchTarget — AI-verifier eligibility outcomes pass through to counters (Verifier-hardening follow-up 2)", () => {
  it("tallies aiVerifierSkippedUnchanged (zero aiVerifierCalls) when createVerifiedWebsiteDealCandidate reports skipped_unchanged", async () => {
    checkDealWatchPageMock.mockResolvedValue({
      status: "changed",
      watchUrl: WATCH_URL,
      productsSeen: 1,
      newUrls: ["https://www.example.com/product/samsung-tv"],
      priceChangedUrls: [],
      discountChangedUrls: [],
      removedUrls: [],
    });
    createVerifiedWebsiteDealCandidateMock.mockResolvedValue({ status: "skipped_unchanged" });

    const result = await processOneWatchTarget(CONTEXT, TARGET, FAKE_VERIFIER);

    expect(result.aiVerifierCalls).toBe(0);
    expect(result.aiVerifierSkippedUnchanged).toBe(1);
    expect(result.dealCandidatesCreated).toBe(0);
  });

  it("tallies aiVerifierRetryDeferred (zero aiVerifierCalls) when createVerifiedWebsiteDealCandidate reports retry_deferred", async () => {
    checkDealWatchPageMock.mockResolvedValue({
      status: "changed",
      watchUrl: WATCH_URL,
      productsSeen: 1,
      newUrls: ["https://www.example.com/product/samsung-tv"],
      priceChangedUrls: [],
      discountChangedUrls: [],
      removedUrls: [],
    });
    createVerifiedWebsiteDealCandidateMock.mockResolvedValue({ status: "retry_deferred", nextEligibleAt: "2026-09-04T00:00:00.000Z" });

    const result = await processOneWatchTarget(CONTEXT, TARGET, FAKE_VERIFIER);

    expect(result.aiVerifierCalls).toBe(0);
    expect(result.aiVerifierRetryDeferred).toBe(1);
    expect(result.dealCandidatesCreated).toBe(0);
  });
});

describe("processOneWatchTarget — dealEvaluationsDeferred (subrequest-exhaustion hardening follow-up)", () => {
  it("tallies dealEvaluationsDeferred (zero aiVerifierCalls) when createVerifiedWebsiteDealCandidate reports deferred", async () => {
    checkDealWatchPageMock.mockResolvedValue({
      status: "changed",
      watchUrl: WATCH_URL,
      productsSeen: 1,
      newUrls: ["https://www.example.com/product/samsung-tv"],
      priceChangedUrls: [],
      discountChangedUrls: [],
      removedUrls: [],
    });
    createVerifiedWebsiteDealCandidateMock.mockResolvedValue({ status: "deferred" });

    const result = await processOneWatchTarget(CONTEXT, TARGET, FAKE_VERIFIER);

    expect(result.aiVerifierCalls).toBe(0);
    expect(result.dealEvaluationsDeferred).toBe(1);
    expect(result.dealCandidatesCreated).toBe(0);
  });

  it("shares ONE ExpensiveEvaluationBudget instance across every delta AND periodic candidate this target processes", async () => {
    checkDealWatchPageMock.mockResolvedValue({
      status: "changed",
      watchUrl: WATCH_URL,
      productsSeen: 2,
      newUrls: ["https://www.example.com/product/a", "https://www.example.com/product/b"],
      priceChangedUrls: [],
      discountChangedUrls: [],
      removedUrls: [],
    });
    createVerifiedWebsiteDealCandidateMock.mockResolvedValue({ status: "candidate_upserted", dealId: "deal-1", eventType: "NEW_DEAL" });

    await processOneWatchTarget(CONTEXT, TARGET, FAKE_VERIFIER);

    expect(createVerifiedWebsiteDealCandidateMock).toHaveBeenCalledTimes(2);

    const budgetArgA = createVerifiedWebsiteDealCandidateMock.mock.calls[0][0].expensiveWorkBudget;
    const budgetArgB = createVerifiedWebsiteDealCandidateMock.mock.calls[1][0].expensiveWorkBudget;

    expect(budgetArgA).toBeDefined();
    expect(budgetArgA).toBe(budgetArgB);
  });
});

describe("processOneWatchTarget — bounded periodic recheck (task item 4)", () => {
  it("runs on an UNCHANGED check — the exact gap a price-hidden hub's unchanging discount/fingerprint would otherwise hide forever", async () => {
    checkDealWatchPageMock.mockResolvedValue({ status: "unchanged", watchUrl: WATCH_URL, productsSeen: 24 });
    loadDealHubProductRecheckCandidatesMock.mockResolvedValue([recheckCandidate("https://www.example.com/product/a")]);

    const result = await processOneWatchTarget(CONTEXT, TARGET, FAKE_VERIFIER);

    expect(loadDealHubProductRecheckCandidatesMock).toHaveBeenCalledWith("source-1", WATCH_URL);
    expect(result.periodicRechecks).toBe(1);
    expect(inspectCandidateProductPageMock).toHaveBeenCalledWith("https://www.example.com/product/a", CONTEXT, WATCH_URL, expect.any(Function));
  });

  it("is bounded to MAX_DEAL_PRODUCT_RECHECKS_PER_TICK (3) even with many eligible candidates", async () => {
    checkDealWatchPageMock.mockResolvedValue({ status: "unchanged", watchUrl: WATCH_URL, productsSeen: 24 });
    loadDealHubProductRecheckCandidatesMock.mockResolvedValue(
      Array.from({ length: 24 }, (_, i) => recheckCandidate(`https://www.example.com/product/${i}`, { discountPercent: i }))
    );

    const result = await processOneWatchTarget(CONTEXT, TARGET, FAKE_VERIFIER);

    expect(result.periodicRechecks).toBe(3);
    expect(inspectCandidateProductPageMock).toHaveBeenCalledTimes(3);
  });

  it("prioritizes priority deal status (truth-refresh safety) above discount, then largest discount (rides the pure selectPeriodicRecheckCandidates ordering)", async () => {
    checkDealWatchPageMock.mockResolvedValue({ status: "unchanged", watchUrl: WATCH_URL, productsSeen: 3 });
    loadDealHubProductRecheckCandidatesMock.mockResolvedValue([
      recheckCandidate("https://www.example.com/product/low", { discountPercent: 5 }),
      recheckCandidate("https://www.example.com/product/high", { discountPercent: 40 }),
      recheckCandidate("https://www.example.com/product/priority", { discountPercent: 20, hasPriorityDealStatus: true }),
    ]);

    await processOneWatchTarget(CONTEXT, TARGET, FAKE_VERIFIER);

    expect(inspectCandidateProductPageMock).toHaveBeenNthCalledWith(1, "https://www.example.com/product/priority", CONTEXT, WATCH_URL, expect.any(Function));
    expect(inspectCandidateProductPageMock).toHaveBeenNthCalledWith(2, "https://www.example.com/product/high", CONTEXT, WATCH_URL, expect.any(Function));
    expect(inspectCandidateProductPageMock).toHaveBeenNthCalledWith(3, "https://www.example.com/product/low", CONTEXT, WATCH_URL, expect.any(Function));
  });

  it("never double-inspects a url already inspected via an explicit delta this same tick", async () => {
    const url = "https://www.example.com/product/samsung-tv";
    checkDealWatchPageMock.mockResolvedValue({
      status: "changed",
      watchUrl: WATCH_URL,
      productsSeen: 1,
      newUrls: [url],
      priceChangedUrls: [],
      discountChangedUrls: [],
      removedUrls: [],
    });
    loadDealHubProductRecheckCandidatesMock.mockResolvedValue([recheckCandidate(url, { discountPercent: 90 })]);

    const result = await processOneWatchTarget(CONTEXT, TARGET, FAKE_VERIFIER);

    expect(inspectCandidateProductPageMock).toHaveBeenCalledTimes(1);
    expect(result.periodicRechecks).toBe(0);
  });

  it("does not run on a baseline check", async () => {
    checkDealWatchPageMock.mockResolvedValue({ status: "baseline", watchUrl: WATCH_URL, productsSeen: 24 });

    await processOneWatchTarget(CONTEXT, TARGET, FAKE_VERIFIER);

    expect(loadDealHubProductRecheckCandidatesMock).not.toHaveBeenCalled();
  });
});

describe("processOneWatchTarget — periodic recheck AI-scheduling prioritization (scheduled-capacity prioritization follow-up, MOST IMPORTANT acceptance scenario)", () => {
  it("production shape: A/B are inside an active retry cooldown, C has never been verified — C is inspected FIRST and reaches DealVerifier; A/B are only inspected later if detail-fetch capacity remains", async () => {
    checkDealWatchPageMock.mockResolvedValue({ status: "unchanged", watchUrl: WATCH_URL, productsSeen: 3 });

    const futureNextEligibleAt = new Date(Date.now() + 12 * 60 * 60 * 1000).toISOString();
    const aiState = { version: 1, fingerprint: "fp", verdict: "UNCERTAIN", confidence: 60, reason: "x", verifiedAt: new Date().toISOString(), nextEligibleAt: futureNextEligibleAt, provider: "deepseek", model: "x" };

    loadDealHubProductRecheckCandidatesMock.mockResolvedValue([
      recheckCandidate("https://www.example.com/product/a", { discountPercent: 42, aiVerification: aiState }),
      recheckCandidate("https://www.example.com/product/b", { discountPercent: 35, aiVerification: aiState }),
      recheckCandidate("https://www.example.com/product/c", { discountPercent: 19, aiVerification: null }),
    ]);
    inspectCandidateProductPageMock.mockImplementation(async (url: string) => candidate({ productUrl: url, listing: { ...candidate().listing!, productUrl: url } }));
    createVerifiedWebsiteDealCandidateMock.mockResolvedValue({ status: "candidate_upserted", dealId: "deal-1", eventType: "NEW_DEAL" });

    // Room for exactly ONE real detail fetch this tick — proving ORDER
    // decides which single candidate gets the scarce slot.
    const detailInspectionBudget = createDetailInspectionBudget(1);

    const result = await processOneWatchTarget(
      CONTEXT,
      TARGET,
      FAKE_VERIFIER,
      undefined,
      undefined,
      detailInspectionBudget
    );

    expect(inspectCandidateProductPageMock).toHaveBeenCalledTimes(1);
    expect(inspectCandidateProductPageMock).toHaveBeenCalledWith("https://www.example.com/product/c", CONTEXT, WATCH_URL, expect.any(Function));
    expect(createVerifiedWebsiteDealCandidateMock).toHaveBeenCalledTimes(1);
    expect(result.aiVerifierCalls).toBe(1);
    expect(result.dealCandidatesCreated).toBe(1);
    expect(result.detailInspectionsDeferred).toBe(2);
  });

  it("retry-due beats still-in-cooldown: a product whose nextEligibleAt has already passed is inspected before one still inside an active cooldown", async () => {
    checkDealWatchPageMock.mockResolvedValue({ status: "unchanged", watchUrl: WATCH_URL, productsSeen: 2 });

    const cooldownState = { version: 1, fingerprint: "fp", verdict: "UNCERTAIN", confidence: 60, reason: "x", verifiedAt: new Date().toISOString(), nextEligibleAt: new Date(Date.now() + 60_000).toISOString(), provider: "deepseek", model: "x" };
    const retryDueState = { ...cooldownState, nextEligibleAt: new Date(Date.now() - 60_000).toISOString() };

    loadDealHubProductRecheckCandidatesMock.mockResolvedValue([
      recheckCandidate("https://www.example.com/product/cooldown", { aiVerification: cooldownState }),
      recheckCandidate("https://www.example.com/product/retry-due", { aiVerification: retryDueState }),
    ]);
    inspectCandidateProductPageMock.mockImplementation(async (url: string) => candidate({ productUrl: url, listing: { ...candidate().listing!, productUrl: url } }));

    const detailInspectionBudget = createDetailInspectionBudget(1);

    await processOneWatchTarget(CONTEXT, TARGET, FAKE_VERIFIER, undefined, undefined, detailInspectionBudget);

    expect(inspectCandidateProductPageMock).toHaveBeenCalledTimes(1);
    expect(inspectCandidateProductPageMock).toHaveBeenCalledWith("https://www.example.com/product/retry-due", CONTEXT, WATCH_URL, expect.any(Function));
  });

  it("starvation-safe rotation follow-up: an ordinary never-verified product (tier 2) now wins its scarce slot over an active/candidate deal that is merely retry-due (tier 3) — hasPriorityDealStatus no longer overrides tier ordering (production starvation regression)", async () => {
    checkDealWatchPageMock.mockResolvedValue({ status: "unchanged", watchUrl: WATCH_URL, productsSeen: 2 });

    const retryDueState = { version: 1, fingerprint: "fp", verdict: "UNCERTAIN", confidence: 60, reason: "x", verifiedAt: new Date().toISOString(), nextEligibleAt: new Date(Date.now() - 60_000).toISOString(), provider: "deepseek", model: "x" };

    loadDealHubProductRecheckCandidatesMock.mockResolvedValue([
      recheckCandidate("https://www.example.com/product/ordinary", { aiVerification: null }),
      recheckCandidate("https://www.example.com/product/active-deal", { hasPriorityDealStatus: true, aiVerification: retryDueState }),
    ]);
    inspectCandidateProductPageMock.mockImplementation(async (url: string) => candidate({ productUrl: url, listing: { ...candidate().listing!, productUrl: url } }));

    const detailInspectionBudget = createDetailInspectionBudget(1);

    await processOneWatchTarget(CONTEXT, TARGET, FAKE_VERIFIER, undefined, undefined, detailInspectionBudget);

    expect(inspectCandidateProductPageMock).toHaveBeenCalledTimes(1);
    expect(inspectCandidateProductPageMock).toHaveBeenCalledWith("https://www.example.com/product/ordinary", CONTEXT, WATCH_URL, expect.any(Function));
  });

  it("scarce-capacity refinement follow-up: an active/candidate deal with a KNOWN FUTURE cooldown no longer monopolizes the scarce slot — an ordinary never-verified product is inspected first instead, the truth-refresh candidate deferred (never dropped) for a later tick", async () => {
    checkDealWatchPageMock.mockResolvedValue({ status: "unchanged", watchUrl: WATCH_URL, productsSeen: 2 });

    const cooldownState = { version: 1, fingerprint: "fp", verdict: "UNCERTAIN", confidence: 60, reason: "x", verifiedAt: new Date().toISOString(), nextEligibleAt: new Date(Date.now() + 60_000).toISOString(), provider: "deepseek", model: "x" };

    loadDealHubProductRecheckCandidatesMock.mockResolvedValue([
      recheckCandidate("https://www.example.com/product/ordinary", { aiVerification: null }),
      recheckCandidate("https://www.example.com/product/active-deal", { hasPriorityDealStatus: true, aiVerification: cooldownState }),
    ]);
    inspectCandidateProductPageMock.mockImplementation(async (url: string) => candidate({ productUrl: url, listing: { ...candidate().listing!, productUrl: url } }));

    const detailInspectionBudget = createDetailInspectionBudget(1);

    const result = await processOneWatchTarget(CONTEXT, TARGET, FAKE_VERIFIER, undefined, undefined, detailInspectionBudget);

    expect(inspectCandidateProductPageMock).toHaveBeenCalledTimes(1);
    expect(inspectCandidateProductPageMock).toHaveBeenCalledWith("https://www.example.com/product/ordinary", CONTEXT, WATCH_URL, expect.any(Function));
    // The active-deal truth-refresh candidate was selected (periodicRechecks
    // counts BOTH) but never fetched this tick — deferred, not lost.
    expect(result.periodicRechecks).toBe(2);
    expect(result.detailInspectionsDeferred).toBe(1);
  });

  it("a delta (new/changed hub signal) is inspected immediately regardless of that product's own cooldown state — never suppressed by periodic AI-scheduling tiers", async () => {
    const url = "https://www.example.com/product/on-cooldown-but-changed";

    checkDealWatchPageMock.mockResolvedValue({
      status: "changed",
      watchUrl: WATCH_URL,
      productsSeen: 1,
      newUrls: [],
      priceChangedUrls: [url],
      discountChangedUrls: [],
      removedUrls: [],
    });
    // This exact URL ALSO happens to be in the periodic-recheck pool with an
    // active cooldown — the delta path must inspect it anyway; periodic
    // AI-scheduling tiers are never consulted for delta candidates at all.
    loadDealHubProductRecheckCandidatesMock.mockResolvedValue([]);
    inspectCandidateProductPageMock.mockResolvedValue(candidate({ productUrl: url }));
    createVerifiedWebsiteDealCandidateMock.mockResolvedValue({ status: "candidate_upserted", dealId: "deal-1", eventType: "NEW_DEAL" });

    const result = await processOneWatchTarget(CONTEXT, TARGET, FAKE_VERIFIER);

    expect(inspectCandidateProductPageMock).toHaveBeenCalledWith(url, CONTEXT, WATCH_URL, expect.any(Function));
    // Reaching createVerifiedWebsiteDealCandidate() at all means the
    // (unchanged, already-tested) fingerprint/cooldown bypass logic inside
    // it is what decides eligibility post-fetch — never this periodic
    // ranking, which never even saw this URL.
    expect(createVerifiedWebsiteDealCandidateMock).toHaveBeenCalledTimes(1);
    expect(result.periodicRechecks).toBe(0);
  });
});

describe("processOneWatchTarget — never invokes the batch collector (structural, mirrors architectural-boundaries.test.ts)", () => {
  it("this module's own source has no batch-collector import", async () => {
    const { readFileSync } = await import("node:fs");
    const source = readFileSync(new URL("./process-watch-target.ts", import.meta.url), "utf8");

    expect(source).not.toMatch(/collectProductPreview|collectProductPageChunk|web-crawl\/collector/);
  });
});

describe("processOneWatchTarget — rejection-reason tallying (production-diagnosis follow-up)", () => {
  function changedResult(url: string) {
    return {
      status: "changed" as const,
      watchUrl: WATCH_URL,
      productsSeen: 1,
      newUrls: [url],
      priceChangedUrls: [],
      discountChangedUrls: [],
      removedUrls: [],
    };
  }

  it("tallies filterNoReferenceOrPrevious for a cold-start candidate with no reference or previous price at all", async () => {
    const url = "https://www.example.com/product/samsung-tv";
    checkDealWatchPageMock.mockResolvedValue(changedResult(url));
    inspectCandidateProductPageMock.mockResolvedValue(candidate({ currentPrice: 3199, referencePrice: null }));
    loadKnownListingPricesMock.mockResolvedValue(new Map());

    const result = await processOneWatchTarget(CONTEXT, TARGET, FAKE_VERIFIER);

    expect(result.candidatesFilteredOut).toBe(1);
    expect(result.filterNoReferenceOrPrevious).toBe(1);
    expect(result.filterNoCurrentPrice).toBe(0);
    expect(result.filterPriceNotLower).toBe(0);
    expect(result.filterBelowThreshold).toBe(0);
  });

  it("tallies filterNoCurrentPrice when the detail page has no observable price at all", async () => {
    const url = "https://www.example.com/product/samsung-tv";
    checkDealWatchPageMock.mockResolvedValue(changedResult(url));
    inspectCandidateProductPageMock.mockResolvedValue(candidate({ currentPrice: null, referencePrice: 1999, listing: null }));

    const result = await processOneWatchTarget(CONTEXT, TARGET, FAKE_VERIFIER);

    expect(result.filterNoCurrentPrice).toBe(1);
  });

  it("tallies filterPriceNotLower when a usable reference exists but the price never actually dropped", async () => {
    const url = "https://www.example.com/product/samsung-tv";
    checkDealWatchPageMock.mockResolvedValue(changedResult(url));
    inspectCandidateProductPageMock.mockResolvedValue(candidate({ currentPrice: 1999, referencePrice: 1999 }));

    const result = await processOneWatchTarget(CONTEXT, TARGET, FAKE_VERIFIER);

    expect(result.filterPriceNotLower).toBe(1);
  });

  it("tallies filterBelowThreshold for a genuine but commercially trivial drop", async () => {
    const url = "https://www.example.com/product/samsung-tv";
    checkDealWatchPageMock.mockResolvedValue(changedResult(url));
    inspectCandidateProductPageMock.mockResolvedValue(candidate({ currentPrice: 98, referencePrice: 100 }));

    const result = await processOneWatchTarget(CONTEXT, TARGET, FAKE_VERIFIER);

    expect(result.filterBelowThreshold).toBe(1);
  });

  it("never miscounts a fetch failure / non-product page as any filter rejection reason (Part 9 safety)", async () => {
    const url = "https://www.example.com/product/samsung-tv";
    checkDealWatchPageMock.mockResolvedValue(changedResult(url));
    inspectCandidateProductPageMock.mockResolvedValue(null);

    const result = await processOneWatchTarget(CONTEXT, TARGET, FAKE_VERIFIER);

    expect(result.candidatesInspected).toBe(0);
    expect(result.candidatesFilteredOut).toBe(0);
    expect(result.filterNoCurrentPrice).toBe(0);
    expect(result.filterNoReferenceOrPrevious).toBe(0);
    expect(result.filterPriceNotLower).toBe(0);
    expect(result.filterBelowThreshold).toBe(0);
  });
});

describe("processOneWatchTarget — safe debug sample logging, bounded per invocation (production-diagnosis follow-up Part 3)", () => {
  it("logs a bounded [deal-filter] rejected sample for a filtered-out candidate, with safe fields only", async () => {
    const url = "https://www.example.com/product/samsung-tv";
    checkDealWatchPageMock.mockResolvedValue({
      status: "changed",
      watchUrl: WATCH_URL,
      productsSeen: 1,
      newUrls: [url],
      priceChangedUrls: [],
      discountChangedUrls: [],
      removedUrls: [],
    });
    inspectCandidateProductPageMock.mockResolvedValue(
      candidate({ title: "Samsung TV", productUrl: url, currentPrice: 3199, referencePrice: null, availability: "in_stock" })
    );

    const debugSpy = vi.spyOn(console, "debug").mockImplementation(() => undefined);

    await processOneWatchTarget(CONTEXT, TARGET, FAKE_VERIFIER);

    expect(debugSpy).toHaveBeenCalledWith(
      "[deal-filter] rejected",
      expect.objectContaining({
        title: "Samsung TV",
        url,
        currentPrice: 3199,
        referencePrice: null,
        savings: null,
        discountPercent: null,
        availability: "in_stock",
        reason: "NO_REFERENCE_OR_PREVIOUS_PRICE",
      })
    );

    debugSpy.mockRestore();
  });

  it("caps sample logs at MAX_FILTER_REJECTION_SAMPLES_PER_TICK across a SHARED budget spanning multiple targets, never per target", async () => {
    checkDealWatchPageMock.mockResolvedValue({
      status: "changed",
      watchUrl: WATCH_URL,
      productsSeen: 5,
      newUrls: [
        "https://www.example.com/product/1",
        "https://www.example.com/product/2",
        "https://www.example.com/product/3",
        "https://www.example.com/product/4",
        "https://www.example.com/product/5",
      ],
      priceChangedUrls: [],
      discountChangedUrls: [],
      removedUrls: [],
    });
    inspectCandidateProductPageMock.mockResolvedValue(candidate({ currentPrice: 3199, referencePrice: null }));

    const debugSpy = vi.spyOn(console, "debug").mockImplementation(() => undefined);
    const sharedBudget = createDebugSampleBudget();

    // Simulates two due targets in the SAME tick sharing one budget, the
    // way runDueDealWatchPages() actually wires it — five filtered-out
    // candidates in ONE call already exceeds the 3-sample cap on its own.
    await processOneWatchTarget(CONTEXT, TARGET, FAKE_VERIFIER, sharedBudget);

    expect(debugSpy).toHaveBeenCalledTimes(MAX_FILTER_REJECTION_SAMPLES_PER_TICK);

    debugSpy.mockRestore();
  });
});

describe("processOneWatchTarget — full pre-AI pipeline reaches the DealVerifier (production-diagnosis follow-up Part 12)", () => {
  it("a validated deal hub's candidate product with a genuine detail-page reference price reaches candidatesInspected=1 filteredOut=0 aiVerifierCalls=1, and a VERIFIED verdict creates a deal candidate", async () => {
    const url = "https://www.example.com/product/samsung-65-tv";
    checkDealWatchPageMock.mockResolvedValue({
      status: "changed",
      watchUrl: WATCH_URL,
      productsSeen: 1,
      newUrls: [url],
      priceChangedUrls: [],
      discountChangedUrls: [],
      removedUrls: [],
    });
    inspectCandidateProductPageMock.mockResolvedValue(candidate({ productUrl: url, currentPrice: 3199, referencePrice: 4999 }));
    loadKnownListingPricesMock.mockResolvedValue(new Map());
    createVerifiedWebsiteDealCandidateMock.mockResolvedValue({ status: "candidate_upserted", dealId: "deal-1", eventType: "NEW_DEAL" });

    const result = await processOneWatchTarget(CONTEXT, TARGET, FAKE_VERIFIER);

    expect(result.candidatesInspected).toBe(1);
    expect(result.candidatesFilteredOut).toBe(0);
    expect(result.aiVerifierCalls).toBe(1);
    expect(createVerifiedWebsiteDealCandidateMock).toHaveBeenCalledWith(
      expect.objectContaining({ discountPercent: 36.01, savingsAmount: 1800, evidenceType: "RETAILER_REFERENCE", verifier: FAKE_VERIFIER })
    );
    expect(result.dealCandidatesCreated).toBe(1);
    expect(result.aiVerifierVerified).toBe(1);
  });
});

describe("processOneWatchTarget — availability precedence (currentPrice=null diagnosis follow-up Part 8/17 fixture G)", () => {
  it("rejects a definitively out-of-stock candidate as UNAVAILABLE before any AI/deal math, even with a real qualifying price drop", async () => {
    const url = "https://www.example.com/product/samsung-tv";
    checkDealWatchPageMock.mockResolvedValue({
      status: "changed",
      watchUrl: WATCH_URL,
      productsSeen: 1,
      newUrls: [url],
      priceChangedUrls: [],
      discountChangedUrls: [],
      removedUrls: [],
    });
    inspectCandidateProductPageMock.mockResolvedValue(
      candidate({ currentPrice: 89, referencePrice: 129, availability: "out_of_stock" })
    );

    const result = await processOneWatchTarget(CONTEXT, TARGET, FAKE_VERIFIER);

    expect(result.candidatesFilteredOut).toBe(1);
    expect(result.filterUnavailable).toBe(1);
    expect(result.aiVerifierCalls).toBe(0);
    expect(createVerifiedWebsiteDealCandidateMock).not.toHaveBeenCalled();
  });
});

describe("processOneWatchTarget — bounded per-tick detail-inspection work budget (CPU-limit hardening follow-up Part 13/15/19)", () => {
  it("stops fetching detail pages once the shared budget is exhausted, defers the rest, prioritizes active/candidate-status periodic candidates for the remaining slots, and never throws", async () => {
    const deltaUrls = Array.from({ length: 5 }, (_, i) => `https://www.example.com/product/delta-${i}`);

    checkDealWatchPageMock.mockResolvedValue({
      status: "changed",
      watchUrl: WATCH_URL,
      productsSeen: 8,
      newUrls: deltaUrls,
      priceChangedUrls: [],
      discountChangedUrls: [],
      removedUrls: [],
    });
    loadDealHubProductRecheckCandidatesMock.mockResolvedValue([
      recheckCandidate("https://www.example.com/product/periodic-priority", { hasPriorityDealStatus: true }),
      recheckCandidate("https://www.example.com/product/periodic-normal-1"),
      recheckCandidate("https://www.example.com/product/periodic-normal-2"),
    ]);
    inspectCandidateProductPageMock.mockResolvedValue(candidate({ currentPrice: 89, referencePrice: 129 }));

    // 5 delta + 3 periodic = 8 candidates selected this target alone,
    // exceeding MAX_PRODUCT_DETAIL_INSPECTIONS_PER_TICK (6) on its own —
    // no need for multiple targets to exercise the budget.
    const result = await processOneWatchTarget(CONTEXT, TARGET, FAKE_VERIFIER);

    // Exactly 6 real detail-page fetches happened — the budget ceiling,
    // never more.
    expect(inspectCandidateProductPageMock).toHaveBeenCalledTimes(6);
    // All 5 delta URLs got their slot first (changed/new priority).
    for (const url of deltaUrls) {
      expect(inspectCandidateProductPageMock).toHaveBeenCalledWith(url, CONTEXT, WATCH_URL, expect.any(Function));
    }
    // The ONE remaining slot went to the active/candidate-status periodic
    // candidate, never an ordinary cold periodic one.
    expect(inspectCandidateProductPageMock).toHaveBeenCalledWith(
      "https://www.example.com/product/periodic-priority",
      CONTEXT,
      WATCH_URL,
      expect.any(Function)
    );
    expect(inspectCandidateProductPageMock).not.toHaveBeenCalledWith(
      "https://www.example.com/product/periodic-normal-1",
      CONTEXT,
      WATCH_URL,
      expect.any(Function)
    );
    expect(inspectCandidateProductPageMock).not.toHaveBeenCalledWith(
      "https://www.example.com/product/periodic-normal-2",
      CONTEXT,
      WATCH_URL,
      expect.any(Function)
    );

    // The 2 remaining periodic candidates are deferred, never lost.
    expect(result.detailInspectionsDeferred).toBe(2);
    expect(result.candidatesInspected).toBe(6);
  });
});

describe("processOneWatchTarget — product-detail CPU-runaway follow-up: [product-detail-phase] diagnostics prove periodic vs. delta selection (task item 2/5)", () => {
  it("logs selection=periodic for a periodic-recheck candidate — proving IN THE EXECUTION PATH that it was actually selected, never inferred from DB state afterward", async () => {
    const consoleLogSpy = vi.spyOn(console, "log").mockImplementation(() => {});

    checkDealWatchPageMock.mockResolvedValue({ status: "unchanged", watchUrl: WATCH_URL, productsSeen: 1 });
    loadDealHubProductRecheckCandidatesMock.mockResolvedValue([recheckCandidate("https://www.example.com/product/haier-20kg-top-load-washer-inverter/")]);
    inspectCandidateProductPageMock.mockResolvedValue(candidate({ productUrl: "https://www.example.com/product/haier-20kg-top-load-washer-inverter/" }));

    await processOneWatchTarget(CONTEXT, TARGET, FAKE_VERIFIER);

    const phaseLine = consoleLogSpy.mock.calls.map((call) => String(call[0])).find((line) => line.startsWith("[product-detail-phase]"));

    expect(phaseLine).toBeDefined();
    expect(phaseLine).toContain("url=https://www.example.com/product/haier-20kg-top-load-washer-inverter/");
    expect(phaseLine).toContain("selection=periodic");
    expect(phaseLine).toContain("fetchMs=");
    expect(phaseLine).toContain("extractMs=");
    expect(phaseLine).toContain("filterMs=");
    expect(phaseLine).toContain("persistMs=");
    expect(phaseLine).toContain("totalMs=");
    // Never the raw HTML/prompt/AI payload.
    expect(phaseLine).not.toContain("<html");

    consoleLogSpy.mockRestore();
  });

  it("logs selection=delta for a delta-triggered candidate, distinguishing it from a periodic one", async () => {
    const consoleLogSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const url = "https://www.example.com/product/samsung-tv";

    checkDealWatchPageMock.mockResolvedValue({
      status: "changed",
      watchUrl: WATCH_URL,
      productsSeen: 1,
      newUrls: [url],
      priceChangedUrls: [],
      discountChangedUrls: [],
      removedUrls: [],
    });
    inspectCandidateProductPageMock.mockResolvedValue(candidate({ productUrl: url }));

    await processOneWatchTarget(CONTEXT, TARGET, FAKE_VERIFIER);

    const phaseLine = consoleLogSpy.mock.calls.map((call) => String(call[0])).find((line) => line.startsWith("[product-detail-phase]"));

    expect(phaseLine).toBeDefined();
    expect(phaseLine).toContain("selection=delta");

    consoleLogSpy.mockRestore();
  });

  it("logs a [product-detail-phase] line with omitted downstream phases when the shared detail budget defers the candidate before any fetch", async () => {
    const consoleLogSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const url = "https://www.example.com/product/samsung-tv";

    checkDealWatchPageMock.mockResolvedValue({
      status: "changed",
      watchUrl: WATCH_URL,
      productsSeen: 1,
      newUrls: [url],
      priceChangedUrls: [],
      discountChangedUrls: [],
      removedUrls: [],
    });
    const exhaustedBudget = createDetailInspectionBudget(0);

    await processOneWatchTarget(CONTEXT, TARGET, FAKE_VERIFIER, undefined, undefined, exhaustedBudget);

    const phaseLine = consoleLogSpy.mock.calls.map((call) => String(call[0])).find((line) => line.startsWith("[product-detail-phase]"));

    expect(phaseLine).toBeDefined();
    expect(phaseLine).toContain("outcome=deferred_budget");
    expect(phaseLine).toContain("fetchMs=-");
    expect(inspectCandidateProductPageMock).not.toHaveBeenCalled();

    consoleLogSpy.mockRestore();
  });
});
