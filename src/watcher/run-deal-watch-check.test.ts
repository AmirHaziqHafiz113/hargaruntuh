import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  loadWatchTargetsMock,
  checkDealWatchPageMock,
  inspectCandidateProductPageMock,
  handOffDealWatchCandidatesMock,
  loadDealHubProductRecheckCandidatesMock,
} = vi.hoisted(() => ({
  loadWatchTargetsMock: vi.fn(),
  checkDealWatchPageMock: vi.fn(),
  inspectCandidateProductPageMock: vi.fn(),
  handOffDealWatchCandidatesMock: vi.fn(),
  loadDealHubProductRecheckCandidatesMock: vi.fn(),
}));

vi.mock("./watch-page-repository", () => ({ loadWatchTargets: loadWatchTargetsMock }));
vi.mock("./check-deal-watch-page", () => ({ checkDealWatchPage: checkDealWatchPageMock }));
vi.mock("./inspect-candidate", () => ({ inspectCandidateProductPage: inspectCandidateProductPageMock }));
vi.mock("./handoff", () => ({ handOffDealWatchCandidates: handOffDealWatchCandidatesMock }));
vi.mock("./periodic-recheck-repository", () => ({ loadDealHubProductRecheckCandidates: loadDealHubProductRecheckCandidatesMock }));

import { runDealWatchCheck } from "./run-deal-watch-check";
import type { DealJudge, DealJudgeInput, DealJudgeVerdict, DealWatchRetailerContext, WatchProductCandidate } from "./types";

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
    title: "Widget",
    productUrl: "https://www.example.com/product/widget",
    currentPrice: 89,
    referencePrice: 129,
    currency: "MYR",
    availability: "in_stock",
    imageUrl: null,
    brand: null,
    provenanceWatchUrl: TARGET.normalizedUrl,
    listing: {
      marketplaceSlug: "senheng",
      externalProductId: "sku-1",
      externalMerchantId: "senheng",
      title: "Widget",
      merchantName: "Senheng",
      currentPrice: 89,
      currency: "MYR",
      productUrl: "https://www.example.com/product/widget",
    },
    ...overrides,
  };
}

/** A judge whose verdict is scripted per call, and which records exactly what it was asked to evaluate — for asserting "AI interface receives only filtered candidates". */
function scriptedJudge(verdicts: DealJudgeVerdict[]): DealJudge & { received: DealJudgeInput[] } {
  const received: DealJudgeInput[] = [];
  let call = 0;

  return {
    received,
    evaluate(input: DealJudgeInput): DealJudgeVerdict {
      received.push(input);

      return verdicts[call++] ?? verdicts[verdicts.length - 1];
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  handOffDealWatchCandidatesMock.mockResolvedValue({ runId: "run-1", status: "succeeded" });
  loadDealHubProductRecheckCandidatesMock.mockResolvedValue([]);
});

describe("runDealWatchCheck — unchanged deal page produces no product fetches (task item 14)", () => {
  it("never calls inspectCandidateProductPage when the watch page is unchanged", async () => {
    loadWatchTargetsMock.mockResolvedValue([TARGET]);
    checkDealWatchPageMock.mockResolvedValue({ status: "unchanged", watchUrl: TARGET.normalizedUrl, productsSeen: 1 });

    const summary = await runDealWatchCheck(CONTEXT);

    expect(inspectCandidateProductPageMock).not.toHaveBeenCalled();
    expect(summary).toMatchObject({ watchPagesChecked: 1, watchPagesChanged: 0, candidatesInspected: 0, handedOff: 0 });
  });
});

describe("runDealWatchCheck — AI interface receives only filtered candidates (task item 14)", () => {
  it("does not call the judge for a candidate that fails the cheap deterministic filter", async () => {
    loadWatchTargetsMock.mockResolvedValue([TARGET]);
    checkDealWatchPageMock.mockResolvedValue({
      status: "changed",
      watchUrl: TARGET.normalizedUrl,
      productsSeen: 1,
      newUrls: ["https://www.example.com/product/widget"],
      priceChangedUrls: [],
      discountChangedUrls: [],
      removedUrls: [],
    });
    // No trustworthy discount at all (no reference price) — must never reach the judge.
    inspectCandidateProductPageMock.mockResolvedValue(candidate({ referencePrice: null }));

    const judge = scriptedJudge([{ verdict: "STRONG_DEAL", score: 90, reason: "n/a" }]);
    const summary = await runDealWatchCheck(CONTEXT, { judge });

    expect(judge.received).toHaveLength(0);
    expect(summary.candidatesFilteredOut).toBe(1);
    expect(summary.handedOff).toBe(0);
  });

  it("calls the judge for a candidate that DOES pass the cheap filter, with the deterministic discount/savings already computed", async () => {
    loadWatchTargetsMock.mockResolvedValue([TARGET]);
    checkDealWatchPageMock.mockResolvedValue({
      status: "changed",
      watchUrl: TARGET.normalizedUrl,
      productsSeen: 1,
      newUrls: ["https://www.example.com/product/widget"],
      priceChangedUrls: [],
      discountChangedUrls: [],
      removedUrls: [],
    });
    inspectCandidateProductPageMock.mockResolvedValue(candidate());

    const judge = scriptedJudge([{ verdict: "WATCH", score: 40, reason: "n/a" }]);
    await runDealWatchCheck(CONTEXT, { judge });

    expect(judge.received).toHaveLength(1);
    expect(judge.received[0]).toMatchObject({ currentPrice: 89, referencePrice: 129, discountPercent: expect.any(Number), savingsAmount: expect.any(Number) });
  });
});

describe("runDealWatchCheck — verdict routing (task item 9/14)", () => {
  it("IGNORE creates nothing — no handoff at all", async () => {
    loadWatchTargetsMock.mockResolvedValue([TARGET]);
    checkDealWatchPageMock.mockResolvedValue({
      status: "changed",
      watchUrl: TARGET.normalizedUrl,
      productsSeen: 1,
      newUrls: ["https://www.example.com/product/widget"],
      priceChangedUrls: [],
      discountChangedUrls: [],
      removedUrls: [],
    });
    inspectCandidateProductPageMock.mockResolvedValue(candidate());

    const judge = scriptedJudge([{ verdict: "IGNORE", score: 0, reason: "out of stock" }]);
    const summary = await runDealWatchCheck(CONTEXT, { judge });

    expect(handOffDealWatchCandidatesMock).not.toHaveBeenCalled();
    expect(summary.handedOff).toBe(0);
    expect(summary.judged.IGNORE).toBe(1);
  });

  it("WATCH can remain tracked — handed off to the existing ingestion pipeline", async () => {
    loadWatchTargetsMock.mockResolvedValue([TARGET]);
    checkDealWatchPageMock.mockResolvedValue({
      status: "changed",
      watchUrl: TARGET.normalizedUrl,
      productsSeen: 1,
      newUrls: ["https://www.example.com/product/widget"],
      priceChangedUrls: [],
      discountChangedUrls: [],
      removedUrls: [],
    });
    inspectCandidateProductPageMock.mockResolvedValue(candidate());

    const judge = scriptedJudge([{ verdict: "WATCH", score: 35, reason: "n/a" }]);
    const summary = await runDealWatchCheck(CONTEXT, { judge });

    expect(handOffDealWatchCandidatesMock).toHaveBeenCalledTimes(1);
    expect(summary.judged.WATCH).toBe(1);
    expect(summary.handedOff).toBe(1);
  });

  it("STRONG_DEAL enters the existing candidate path — handed off exactly like WATCH, never a separate deal-writing path", async () => {
    loadWatchTargetsMock.mockResolvedValue([TARGET]);
    checkDealWatchPageMock.mockResolvedValue({
      status: "changed",
      watchUrl: TARGET.normalizedUrl,
      productsSeen: 1,
      newUrls: ["https://www.example.com/product/widget"],
      priceChangedUrls: [],
      discountChangedUrls: [],
      removedUrls: [],
    });
    inspectCandidateProductPageMock.mockResolvedValue(candidate());

    const judge = scriptedJudge([{ verdict: "STRONG_DEAL", score: 90, reason: "n/a" }]);
    const summary = await runDealWatchCheck(CONTEXT, { judge });

    expect(handOffDealWatchCandidatesMock).toHaveBeenCalledTimes(1);
    const [, listings] = handOffDealWatchCandidatesMock.mock.calls[0];
    expect(listings).toEqual([candidate().listing]);
    expect(summary.judged.STRONG_DEAL).toBe(1);
  });

  it("first retailer RRP observation does not activate a deal — this orchestration only ever calls the ingestion handoff, never a deals table directly", async () => {
    loadWatchTargetsMock.mockResolvedValue([TARGET]);
    checkDealWatchPageMock.mockResolvedValue({
      status: "changed",
      watchUrl: TARGET.normalizedUrl,
      productsSeen: 1,
      newUrls: ["https://www.example.com/product/widget"],
      priceChangedUrls: [],
      discountChangedUrls: [],
      removedUrls: [],
    });
    // Only a retailer reference price is known so far — a genuine, first,
    // trustworthy discount signal, but Cheapskit's OWN deal truth (whether
    // it ever becomes `active`) is entirely evaluateDeals()'s job, not this
    // orchestration's.
    inspectCandidateProductPageMock.mockResolvedValue(candidate());

    const judge = scriptedJudge([{ verdict: "STRONG_DEAL", score: 90, reason: "n/a" }]);
    await runDealWatchCheck(CONTEXT, { judge });

    // The ONLY database-affecting call this orchestration ever makes for a
    // qualifying candidate is the shared ingestion handoff — never a direct
    // deals-table write.
    expect(handOffDealWatchCandidatesMock).toHaveBeenCalledTimes(1);
  });
});

describe("runDealWatchCheck — affiliate availability affects priority only, not truth (task item 8/14)", () => {
  it("passing the cheap filter and reaching the judge is unaffected by affiliateUrl being present or absent", async () => {
    loadWatchTargetsMock.mockResolvedValue([TARGET]);
    checkDealWatchPageMock.mockResolvedValue({
      status: "changed",
      watchUrl: TARGET.normalizedUrl,
      productsSeen: 1,
      newUrls: ["https://www.example.com/product/widget"],
      priceChangedUrls: [],
      discountChangedUrls: [],
      removedUrls: [],
    });
    inspectCandidateProductPageMock.mockResolvedValue(
      candidate({ listing: { ...candidate().listing!, affiliateUrl: "https://affiliate.example.com/widget" } })
    );

    const judge = scriptedJudge([{ verdict: "WATCH", score: 40, reason: "n/a" }]);
    await runDealWatchCheck(CONTEXT, { judge });

    expect(judge.received[0].affiliateAvailable).toBe(true);
    // The deal-truth fields the judge receives are computed purely from
    // price data — affiliateAvailable is carried as a SEPARATE field, never
    // folded into discountPercent/savingsAmount.
    expect(judge.received[0].discountPercent).toBeCloseTo(31.01, 1);
  });
});

describe("runDealWatchCheck — no external AI API called end to end (task item 14/16)", () => {
  it("never calls fetch when run with the default (no-op) judge", async () => {
    loadWatchTargetsMock.mockResolvedValue([TARGET]);
    checkDealWatchPageMock.mockResolvedValue({
      status: "changed",
      watchUrl: TARGET.normalizedUrl,
      productsSeen: 1,
      newUrls: ["https://www.example.com/product/widget"],
      priceChangedUrls: [],
      discountChangedUrls: [],
      removedUrls: [],
    });
    inspectCandidateProductPageMock.mockResolvedValue(candidate());

    const fetchSpy = vi.spyOn(globalThis, "fetch");

    await runDealWatchCheck(CONTEXT);

    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});

describe("runDealWatchCheck — watcher execution bounded (task item 13/14)", () => {
  it("never inspects more than MAX_NEW_PRODUCTS_PER_WATCH_CHECK candidates for one changed watch page", async () => {
    const { MAX_NEW_PRODUCTS_PER_WATCH_CHECK } = await import("./config");

    loadWatchTargetsMock.mockResolvedValue([TARGET]);
    const manyUrls = Array.from({ length: MAX_NEW_PRODUCTS_PER_WATCH_CHECK + 5 }, (_, i) => `https://www.example.com/product/${i}`);
    checkDealWatchPageMock.mockResolvedValue({
      status: "changed",
      watchUrl: TARGET.normalizedUrl,
      productsSeen: manyUrls.length,
      newUrls: manyUrls,
      priceChangedUrls: [],
      discountChangedUrls: [],
      removedUrls: [],
    });
    inspectCandidateProductPageMock.mockResolvedValue(candidate());

    await runDealWatchCheck(CONTEXT, { judge: scriptedJudge([{ verdict: "WATCH", score: 40, reason: "n/a" }]) });

    expect(inspectCandidateProductPageMock).toHaveBeenCalledTimes(MAX_NEW_PRODUCTS_PER_WATCH_CHECK);
  });
});
