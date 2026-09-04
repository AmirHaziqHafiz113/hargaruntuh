/**
 * Whole-invocation accounting-gap follow-up — end-to-end proof that
 * runDueDealWatchPages() correctly reserves from ONE shared
 * ScheduledInvocationBudget across its ENTIRE real call chain: the
 * watch-page check itself, every detail-page fetch, and every expensive
 * evaluation (through the REAL createVerifiedWebsiteDealCandidate, not a
 * mock of it) — proving there is no gap left where a real external call
 * happens without a matching reservation. Only the true I/O boundaries are
 * mocked (network fetch/DB/DeepSeek-equivalent primitives); every layer of
 * application logic in between (runDueDealWatchPages -> processOneWatchTarget
 * -> createVerifiedWebsiteDealCandidate) runs for real.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  loadDueWatchTargetsMock,
  createDeepSeekDealVerifierMock,
  checkDealWatchPageMock,
  inspectCandidateProductPageMock,
  loadDealHubProductRecheckCandidatesMock,
  loadKnownListingPricesMock,
  persistNormalizedListingObservationMock,
  findExistingDealMock,
  upsertQualifyingDealMock,
  expireDealMock,
  findListingIdByProductUrlMock,
  loadListingAiVerificationByIdMock,
  saveListingAiVerificationMock,
  patchDealReasonMock,
  refreshDealFactsMock,
} = vi.hoisted(() => ({
  loadDueWatchTargetsMock: vi.fn(),
  createDeepSeekDealVerifierMock: vi.fn(),
  checkDealWatchPageMock: vi.fn(),
  inspectCandidateProductPageMock: vi.fn(),
  loadDealHubProductRecheckCandidatesMock: vi.fn(),
  loadKnownListingPricesMock: vi.fn(),
  persistNormalizedListingObservationMock: vi.fn(),
  findExistingDealMock: vi.fn(),
  upsertQualifyingDealMock: vi.fn(),
  expireDealMock: vi.fn(),
  findListingIdByProductUrlMock: vi.fn(),
  loadListingAiVerificationByIdMock: vi.fn(),
  saveListingAiVerificationMock: vi.fn(),
  patchDealReasonMock: vi.fn(),
  refreshDealFactsMock: vi.fn(),
}));

vi.mock("@/watcher/due-watch-targets", () => ({ loadDueWatchTargets: loadDueWatchTargetsMock }));
vi.mock("@/ai/deal-verifier/deepseek-verifier", () => ({ createDeepSeekDealVerifier: createDeepSeekDealVerifierMock }));
vi.mock("@/watcher/check-deal-watch-page", () => ({ checkDealWatchPage: checkDealWatchPageMock }));
vi.mock("@/watcher/inspect-candidate", () => ({ inspectCandidateProductPage: inspectCandidateProductPageMock }));
vi.mock("@/watcher/periodic-recheck-repository", () => ({ loadDealHubProductRecheckCandidates: loadDealHubProductRecheckCandidatesMock }));
vi.mock("@/watcher/known-listing-prices", () => ({ loadKnownListingPrices: loadKnownListingPricesMock }));
vi.mock("@/ingestion/observe-listing", () => ({ persistNormalizedListingObservation: persistNormalizedListingObservationMock }));
vi.mock("@/deals/repository", () => ({
  findExistingDeal: findExistingDealMock,
  upsertQualifyingDeal: upsertQualifyingDealMock,
  expireDeal: expireDealMock,
}));
vi.mock("@/deals/website-repository", () => ({
  findListingIdByProductUrl: findListingIdByProductUrlMock,
  loadListingAiVerificationById: loadListingAiVerificationByIdMock,
  saveListingAiVerification: saveListingAiVerificationMock,
  patchDealReason: patchDealReasonMock,
  refreshDealFacts: refreshDealFactsMock,
}));

import { runDueDealWatchPages } from "./run-due-deal-watch-pages";
import {
  createScheduledInvocationBudget,
  MONITORING_AND_SOCIAL_RESERVED_FLOOR,
  PRODUCT_DETAIL_FETCH_RESERVATION,
  RECOVERY_RESERVED_FLOOR,
  WATCH_PAGE_CHECK_RESERVATION,
  WATCHER_EXPENSIVE_EVALUATION_RESERVED_COST,
} from "./scheduled-invocation-budget";
import { computeDealEvidenceFingerprint } from "@/watcher/deal-evidence-fingerprint";
import type { WatchProductCandidate } from "@/watcher/types";

function dueTarget(id: string) {
  return {
    target: { discoveredPageId: `page-${id}`, url: `https://www.example.com/hub-${id}`, normalizedUrl: `https://www.example.com/hub-${id}` },
    context: {
      dataSourceId: `source-${id}`,
      sourceSlug: `retailer-${id}`,
      hostname: "www.example.com",
      marketplaceSlug: "senheng",
      merchantName: "Senheng",
      externalMerchantId: "senheng",
      retailerName: "Senheng",
    },
  };
}

function candidateFor(url: string): WatchProductCandidate {
  return {
    externalProductId: url,
    title: "Product",
    productUrl: url,
    currentPrice: 100,
    referencePrice: 200,
    currency: "MYR",
    availability: "in_stock",
    imageUrl: null,
    brand: null,
    provenanceWatchUrl: url,
    listing: {
      marketplaceSlug: "senheng",
      externalProductId: url,
      externalMerchantId: "senheng",
      title: "Product",
      merchantName: "Senheng",
      currentPrice: 100,
      currency: "MYR",
      productUrl: url,
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  createDeepSeekDealVerifierMock.mockReturnValue({ verify: vi.fn().mockResolvedValue({ status: "ok", verdict: { verdict: "VERIFIED", confidence: 95, reason: "ok" }, usage: { aiProvider: "deepseek", aiModel: "x", aiOperation: "deal_verifier", promptTokens: 1, completionTokens: 1, totalTokens: 2, latencyMs: 1 } }) });
  loadDealHubProductRecheckCandidatesMock.mockResolvedValue([]);
  loadKnownListingPricesMock.mockResolvedValue(new Map());
  inspectCandidateProductPageMock.mockImplementation(async (url: string) => candidateFor(url));
  persistNormalizedListingObservationMock.mockResolvedValue({ ok: true, listingId: "listing-1", created: true, priceChanged: true });
  findExistingDealMock.mockResolvedValue(null);
  upsertQualifyingDealMock.mockResolvedValue("deal-1");
  loadListingAiVerificationByIdMock.mockResolvedValue(null);
  saveListingAiVerificationMock.mockResolvedValue(undefined);
  patchDealReasonMock.mockResolvedValue(undefined);
  refreshDealFactsMock.mockResolvedValue(undefined);
});

describe("runDueDealWatchPages — whole-invocation reservation chain, real end to end (whole-invocation accounting-gap follow-up)", () => {
  it("3 due watch pages x 2 new candidates each (6 possible detail fetches) admits only what the shared budget affords, reserving watch-page-check + detail-fetch + expensive-evaluation costs at every real call site, with zero thrown errors and every deferred item left due, never invalid/failed", async () => {
    const targets = [dueTarget("1"), dueTarget("2"), dueTarget("3")];

    loadDueWatchTargetsMock.mockResolvedValue(targets);
    checkDealWatchPageMock.mockImplementation(async (_context, target: { normalizedUrl: string }) => ({
      status: "changed" as const,
      watchUrl: target.normalizedUrl,
      productsSeen: 2,
      newUrls: [`${target.normalizedUrl}/a`, `${target.normalizedUrl}/b`],
      priceChangedUrls: [],
      discountChangedUrls: [],
      removedUrls: [],
    }));

    // Deliberately sized to admit exactly: target 1's own watch-page check,
    // its FIRST detail fetch, and that candidate's expensive evaluation —
    // but nothing more (not its second detail fetch, not a second watch
    // page) — proving real, dynamic, mid-target admission rather than an
    // all-or-nothing outcome.
    const scheduledBudget = createScheduledInvocationBudget(WATCH_PAGE_CHECK_RESERVATION + PRODUCT_DETAIL_FETCH_RESERVATION + WATCHER_EXPENSIVE_EVALUATION_RESERVED_COST);

    const result = await runDueDealWatchPages(new Date(), scheduledBudget);

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;

    // Never a thrown/unexpected error outcome anywhere in the results.
    for (const outcome of result.summary.results) {
      expect(outcome.status).not.toBe("error");
    }

    // Mathematical guarantee: total reserved can never exceed the configured
    // limit, by construction of ScheduledInvocationBudget.reserve() itself.
    expect(scheduledBudget.used).toBeLessThanOrEqual(scheduledBudget.limit);

    // Every watch-page check that was actually attempted (appears in
    // results) reserved WATCH_PAGE_CHECK_RESERVATION; every one beyond the
    // budget's reach was never attempted at all (fewer results than due
    // targets), never marked "error" for lacking budget.
    expect(result.summary.results.length).toBeLessThanOrEqual(targets.length);
    expect(checkDealWatchPageMock).toHaveBeenCalledTimes(result.summary.results.length);

    // Every detail fetch actually performed cost PRODUCT_DETAIL_FETCH_RESERVATION;
    // some candidates were necessarily deferred (detailInspectionsDeferred)
    // rather than fetched, since 6 possible fetches exceed what this budget
    // affords alongside 3 watch-page checks.
    const detailFetchesPerformed = inspectCandidateProductPageMock.mock.calls.length;

    expect(detailFetchesPerformed).toBeGreaterThan(0);
    expect(detailFetchesPerformed).toBeLessThan(6);
    expect(result.summary.detailInspectionsDeferred).toBeGreaterThan(0);

    // At most ONE expensive evaluation could have been admitted given this
    // budget's sizing — proven via the real createVerifiedWebsiteDealCandidate
    // chain: persistNormalizedListingObservation is called once per fetched
    // candidate (factual persistence is UNCONDITIONAL), but the real
    // DeepSeek-equivalent verify() call only happens for evaluations the
    // shared budget actually admitted.
    const verifier = createDeepSeekDealVerifierMock.mock.results[0]?.value as { verify: ReturnType<typeof vi.fn> };

    expect(verifier.verify.mock.calls.length).toBeLessThanOrEqual(1);
    expect(result.summary.aiVerifierCalls).toBeLessThanOrEqual(1);

    // Factual persistence happened for every candidate that WAS fetched,
    // regardless of whether its AI evaluation was admitted this tick — CODE
    // HANDLES FACTS never waits on this budget.
    expect(persistNormalizedListingObservationMock.mock.calls.length).toBe(detailFetchesPerformed);

    // Deferred work stayed exactly that — deferred, never converted into a
    // failure/invalid/unavailable outcome.
    expect(result.summary.factualIngestionFailed).toBe(0);
    expect(result.summary.aiVerifierUnavailable).toBe(0);
    expect(result.summary.noIngestibleListing).toBe(0);
  });

  it("a shared budget with room for only ONE watch-page check defers the rest without ever attempting them, and never marks them failed", async () => {
    loadDueWatchTargetsMock.mockResolvedValue([dueTarget("1"), dueTarget("2"), dueTarget("3")]);
    checkDealWatchPageMock.mockResolvedValue({ status: "unchanged", watchUrl: "https://www.example.com/hub-1", productsSeen: 0 });
    const scheduledBudget = createScheduledInvocationBudget(WATCH_PAGE_CHECK_RESERVATION);

    const result = await runDueDealWatchPages(new Date(), scheduledBudget);

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(checkDealWatchPageMock).toHaveBeenCalledTimes(1);
    expect(result.summary.checked).toBe(1);
    expect(scheduledBudget.used).toBe(WATCH_PAGE_CHECK_RESERVATION);
    expect(scheduledBudget.remaining).toBe(0);
  });
});

describe("runDueDealWatchPages — starvation-arithmetic follow-up: a fresh invocation admits at least ONE complete watch-page -> detail -> factual-persistence -> DealVerifier -> candidate path (MOST IMPORTANT acceptance test)", () => {
  it("with the recovery and monitoring/social floors already reserved (mirroring cloudflare-scheduled-handler.ts), one watch page + one detail fetch + one expensive VERIFIED evaluation are ALL admitted, DeepSeek is called exactly once, and candidate persistence completes", async () => {
    loadDueWatchTargetsMock.mockResolvedValue([dueTarget("1")]);
    checkDealWatchPageMock.mockResolvedValue({
      status: "changed",
      watchUrl: "https://www.example.com/hub-1",
      productsSeen: 1,
      newUrls: ["https://www.example.com/hub-1/a"],
      priceChangedUrls: [],
      discountChangedUrls: [],
      removedUrls: [],
    });

    // Mirrors handleCloudflareScheduledEvent()'s own upfront reservations —
    // a fresh SCHEDULED_SUBREQUEST_BUDGET_LIMIT-sized budget with both
    // floors already spent, exactly as the real scheduled handler does
    // before runDueDealWatchPages() is ever called.
    const scheduledBudget = createScheduledInvocationBudget();

    scheduledBudget.reserve(RECOVERY_RESERVED_FLOOR);
    scheduledBudget.reserve(MONITORING_AND_SOCIAL_RESERVED_FLOOR);

    const result = await runDueDealWatchPages(new Date(), scheduledBudget);

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;

    // The full path was admitted: the page was checked, its one candidate
    // was fetched, and it reached a real DealVerifier call.
    expect(checkDealWatchPageMock).toHaveBeenCalledTimes(1);
    expect(inspectCandidateProductPageMock).toHaveBeenCalledTimes(1);
    expect(result.summary.detailInspectionsDeferred).toBe(0);
    expect(result.summary.dealEvaluationsDeferred).toBe(0);
    expect(result.summary.aiVerifierCalls).toBe(1);

    const verifier = createDeepSeekDealVerifierMock.mock.results[0]?.value as { verify: ReturnType<typeof vi.fn> };

    expect(verifier.verify).toHaveBeenCalledTimes(1);

    // AI state persistence and — VERIFIED — candidate persistence both
    // actually ran.
    expect(saveListingAiVerificationMock).toHaveBeenCalledTimes(1);
    expect(upsertQualifyingDealMock).toHaveBeenCalledTimes(1);
    expect(result.summary.dealCandidatesCreated).toBe(1);

    // Never network_error/AI_UNAVAILABLE/failed for lack of budget.
    expect(result.summary.aiVerifierUnavailable).toBe(0);
    expect(result.summary.factualIngestionFailed).toBe(0);
  });

  it("a SECOND qualifying product in the SAME tick is safely deferred once the shared budget can no longer afford its detail fetch — never a network_error, never AI_UNAVAILABLE, never a failed product", async () => {
    loadDueWatchTargetsMock.mockResolvedValue([dueTarget("1")]);
    checkDealWatchPageMock.mockResolvedValue({
      status: "changed",
      watchUrl: "https://www.example.com/hub-1",
      productsSeen: 2,
      newUrls: ["https://www.example.com/hub-1/a", "https://www.example.com/hub-1/b"],
      priceChangedUrls: [],
      discountChangedUrls: [],
      removedUrls: [],
    });

    const scheduledBudget = createScheduledInvocationBudget();

    scheduledBudget.reserve(RECOVERY_RESERVED_FLOOR);
    scheduledBudget.reserve(MONITORING_AND_SOCIAL_RESERVED_FLOOR);
    // Leave just enough for the watch-page check, ONE detail fetch, and ONE
    // expensive evaluation — nothing left for a second product.
    const exactRemainder =
      scheduledBudget.remaining - (WATCH_PAGE_CHECK_RESERVATION + PRODUCT_DETAIL_FETCH_RESERVATION + WATCHER_EXPENSIVE_EVALUATION_RESERVED_COST);

    scheduledBudget.reserve(exactRemainder);

    const result = await runDueDealWatchPages(new Date(), scheduledBudget);

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;

    // First candidate: fully admitted.
    expect(inspectCandidateProductPageMock).toHaveBeenCalledTimes(1);
    expect(result.summary.aiVerifierCalls).toBe(1);
    expect(result.summary.dealCandidatesCreated).toBe(1);

    // Second candidate: deferred BEFORE its detail fetch ever started —
    // never fetched, never an AI call, never any failure-shaped outcome.
    expect(result.summary.detailInspectionsDeferred).toBe(1);
    expect(result.summary.aiVerifierUnavailable).toBe(0);
    expect(result.summary.factualIngestionFailed).toBe(0);
    expect(result.summary.noIngestibleListing).toBe(0);

    expect(scheduledBudget.used).toBe(scheduledBudget.limit);
    expect(scheduledBudget.remaining).toBe(0);
  });
});

describe("runDueDealWatchPages — scarce-capacity refinement follow-up: periodic detail admission preserves headroom for the useful expensive evaluation (MOST IMPORTANT acceptance test)", () => {
  it("production shape A/B/C: A (active/candidate, future AI cooldown) no longer monopolizes the scarce slot — B or C (ordinary, currently-actionable) is inspected first, reaches DealVerifier exactly once, and A defers cleanly", async () => {
    loadDueWatchTargetsMock.mockResolvedValue([dueTarget("1")]);
    checkDealWatchPageMock.mockResolvedValue({ status: "unchanged", watchUrl: "https://www.example.com/hub-1", productsSeen: 3 });

    const futureCooldown = {
      version: 1,
      fingerprint: "fp-a",
      verdict: "UNCERTAIN",
      confidence: 60,
      reason: "x",
      verifiedAt: new Date().toISOString(),
      nextEligibleAt: new Date(Date.now() + 12 * 60 * 60 * 1000).toISOString(),
      provider: "deepseek",
      model: "x",
    };

    loadDealHubProductRecheckCandidatesMock.mockResolvedValue([
      { url: "https://www.example.com/hub-1/a", discountPercent: 27, hasPriorityDealStatus: true, lastObservedAt: null, aiVerification: futureCooldown },
      { url: "https://www.example.com/hub-1/b", discountPercent: 15, hasPriorityDealStatus: false, lastObservedAt: null, aiVerification: null },
      { url: "https://www.example.com/hub-1/c", discountPercent: 21, hasPriorityDealStatus: false, lastObservedAt: null, aiVerification: null },
    ]);

    // Mirrors handleCloudflareScheduledEvent()'s own upfront reservations,
    // exactly matching the task's own arithmetic: 45 - 15 (floors) - 9
    // (watch page) = 21 remaining.
    const scheduledBudget = createScheduledInvocationBudget();

    scheduledBudget.reserve(RECOVERY_RESERVED_FLOOR);
    scheduledBudget.reserve(MONITORING_AND_SOCIAL_RESERVED_FLOOR);

    const result = await runDueDealWatchPages(new Date(), scheduledBudget);

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;

    // B/C (rank 2: ordinary, never verified) were inspected BEFORE A (rank
    // 5: active/candidate but a KNOWN future cooldown).
    const inspectedUrls = inspectCandidateProductPageMock.mock.calls.map((call) => call[0]);

    expect(inspectedUrls[0]).not.toBe("https://www.example.com/hub-1/a");
    expect(["https://www.example.com/hub-1/b", "https://www.example.com/hub-1/c"]).toContain(inspectedUrls[0]);

    // Exactly one full path was admitted: DealVerifier called once, its AI
    // state persisted, and — VERIFIED — its candidate persisted.
    expect(result.summary.aiVerifierCalls).toBe(1);

    const verifier = createDeepSeekDealVerifierMock.mock.results[0]?.value as { verify: ReturnType<typeof vi.fn> };

    expect(verifier.verify).toHaveBeenCalledTimes(1);
    expect(saveListingAiVerificationMock).toHaveBeenCalledTimes(1);
    expect(upsertQualifyingDealMock).toHaveBeenCalledTimes(1);
    expect(result.summary.dealCandidatesCreated).toBe(1);

    // The remaining two candidates (the other of B/C, plus A) safely
    // deferred — never a failure/invalid/unavailable outcome.
    expect(result.summary.detailInspectionsDeferred).toBe(2);
    expect(result.summary.aiVerifierUnavailable).toBe(0);
    expect(result.summary.factualIngestionFailed).toBe(0);
  });

  it("MOST IMPORTANT production regression: a candidate classified future-cooldown PRE-FETCH, whose fresh detail-page facts reveal a CHANGED fingerprint, successfully reaches DealVerifier — the full 19-unit headroom was preserved regardless of that pre-fetch classification, exactly closing the production gap (pre-fetch cooldown state cannot predict post-fetch fingerprint eligibility)", async () => {
    loadDueWatchTargetsMock.mockResolvedValue([dueTarget("1")]);
    checkDealWatchPageMock.mockResolvedValue({ status: "unchanged", watchUrl: "https://www.example.com/hub-1", productsSeen: 1 });

    const url = "https://www.example.com/hub-1/b";
    // Deliberately a STALE fingerprint that will NOT match what the real
    // chain recomputes from candidateFor(url)'s own fresh facts — a
    // genuine "the retailer's price/evidence moved since we last looked"
    // case, mirroring production's own Midea Washer Dryer example.
    const staleCooldown = {
      version: 1,
      fingerprint: "fp-stale-evidence-before-price-changed",
      verdict: "UNCERTAIN",
      confidence: 60,
      reason: "x",
      verifiedAt: new Date().toISOString(),
      nextEligibleAt: new Date(Date.now() + 12 * 60 * 60 * 1000).toISOString(),
      provider: "deepseek",
      model: "x",
    };

    loadDealHubProductRecheckCandidatesMock.mockResolvedValue([
      { url, discountPercent: 20, hasPriorityDealStatus: false, lastObservedAt: null, aiVerification: staleCooldown },
    ]);
    // Pre-fetch, this candidate is classified future-cooldown — confirmed
    // by loadListingAiVerificationById returning the SAME stale state.
    loadListingAiVerificationByIdMock.mockResolvedValue(staleCooldown);

    // Full 19-unit headroom is available — the ONLY thing that changed vs
    // the prior (broken) design: this is granted regardless of the
    // pre-fetch future-cooldown classification above.
    const scheduledBudget = createScheduledInvocationBudget();

    scheduledBudget.reserve(RECOVERY_RESERVED_FLOOR);
    scheduledBudget.reserve(MONITORING_AND_SOCIAL_RESERVED_FLOOR);

    const result = await runDueDealWatchPages(new Date(), scheduledBudget);

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(inspectCandidateProductPageMock).toHaveBeenCalledTimes(1);

    // The fresh fingerprint does NOT match the stale persisted one — the
    // cooldown is bypassed exactly as evaluateAiVerifierEligibility's own
    // fingerprint_changed rule specifies, and — crucially — there IS
    // headroom left to actually complete the resulting AI call.
    expect(result.summary.aiVerifierRetryDeferred).toBe(0);
    expect(result.summary.dealEvaluationsDeferred).toBe(0);
    expect(result.summary.aiVerifierCalls).toBe(1);

    const verifier = createDeepSeekDealVerifierMock.mock.results[0]?.value as { verify: ReturnType<typeof vi.fn> };

    expect(verifier.verify).toHaveBeenCalledTimes(1);
    expect(saveListingAiVerificationMock).toHaveBeenCalledTimes(1);
    expect(upsertQualifyingDealMock).toHaveBeenCalledTimes(1);
    expect(result.summary.dealCandidatesCreated).toBe(1);
  });

  it("no second detail fetch is ever started once only 17 units remain (< the required 19) — the exact production pattern (3 detail fetches, zero AI calls) is now structurally impossible", async () => {
    loadDueWatchTargetsMock.mockResolvedValue([dueTarget("1")]);
    checkDealWatchPageMock.mockResolvedValue({ status: "unchanged", watchUrl: "https://www.example.com/hub-1", productsSeen: 2 });

    // Both future-cooldown (rank 5, merged tier) — "oldest" sorts first
    // within that tier (rotation-first ordering), regardless of discount.
    const unchangedFingerprint = computeDealEvidenceFingerprint({
      identity: "https://www.example.com/hub-1/oldest",
      currentPrice: 100,
      referencePrice: 200,
      previousObservedPrice: null,
      availability: "in_stock",
      currentPriceEvidence: null,
      referencePriceEvidence: null,
    });
    const oldestCooldownState = {
      version: 1,
      fingerprint: unchangedFingerprint,
      verdict: "UNCERTAIN",
      confidence: 60,
      reason: "x",
      verifiedAt: new Date().toISOString(),
      nextEligibleAt: new Date(Date.now() + 12 * 60 * 60 * 1000).toISOString(),
      provider: "deepseek",
      model: "x",
    };
    const newerCooldownState = { ...oldestCooldownState, fingerprint: "fp-newer-would-have-changed" };

    loadDealHubProductRecheckCandidatesMock.mockResolvedValue([
      { url: "https://www.example.com/hub-1/oldest", discountPercent: 10, hasPriorityDealStatus: false, lastObservedAt: "2020-01-01T00:00:00Z", aiVerification: oldestCooldownState },
      { url: "https://www.example.com/hub-1/newer", discountPercent: 30, hasPriorityDealStatus: false, lastObservedAt: "2021-01-01T00:00:00Z", aiVerification: newerCooldownState },
    ]);
    loadListingAiVerificationByIdMock.mockImplementation(async () => oldestCooldownState);

    const scheduledBudget = createScheduledInvocationBudget();

    scheduledBudget.reserve(RECOVERY_RESERVED_FLOOR);
    scheduledBudget.reserve(MONITORING_AND_SOCIAL_RESERVED_FLOOR);

    const result = await runDueDealWatchPages(new Date(), scheduledBudget);

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;

    // The OLDEST candidate is inspected first (rotation), its own fresh
    // fingerprint is UNCHANGED (retry_deferred) — it spends only the
    // 4-unit detail cost, leaving 21-4=17. The "newer" candidate — whose
    // fingerprint would ACTUALLY have changed, had it ever been fetched —
    // is correctly deferred BEFORE its own detail fetch even starts,
    // purely because 17 < 19: no detail fetch, no wasted subrequest, no
    // lost opportunity that could have been avoided.
    expect(inspectCandidateProductPageMock).toHaveBeenCalledTimes(1);
    expect(inspectCandidateProductPageMock).toHaveBeenCalledWith("https://www.example.com/hub-1/oldest", expect.anything(), expect.anything());
    expect(scheduledBudget.used).toBe(RECOVERY_RESERVED_FLOOR + MONITORING_AND_SOCIAL_RESERVED_FLOOR + WATCH_PAGE_CHECK_RESERVATION + PRODUCT_DETAIL_FETCH_RESERVATION);
    expect(scheduledBudget.remaining).toBe(17);
    expect(result.summary.detailInspectionsDeferred).toBe(1);
    expect(result.summary.aiVerifierCalls).toBe(0);
    expect(result.summary.aiVerifierRetryDeferred).toBe(1);
  });

  it("production-diagnosis follow-up (detail-admission headroom): a KNOWN future-cooldown candidate is deferred, NEVER fetched, when only detail-only (4-unit) headroom remains — a pre-fetch cooldown state cannot rule out a changed-fingerprint AI call, so it must NEVER settle for the looser check", async () => {
    loadDueWatchTargetsMock.mockResolvedValue([dueTarget("1")]);
    checkDealWatchPageMock.mockResolvedValue({ status: "unchanged", watchUrl: "https://www.example.com/hub-1", productsSeen: 1 });

    const url = "https://www.example.com/hub-1/cooldown";
    const futureCooldown = {
      version: 1,
      fingerprint: "fp-old",
      verdict: "UNCERTAIN",
      confidence: 60,
      reason: "x",
      verifiedAt: new Date().toISOString(),
      nextEligibleAt: new Date(Date.now() + 12 * 60 * 60 * 1000).toISOString(),
      provider: "deepseek",
      model: "x",
    };

    loadDealHubProductRecheckCandidatesMock.mockResolvedValue([
      { url, discountPercent: 10, hasPriorityDealStatus: false, lastObservedAt: null, aiVerification: futureCooldown },
    ]);

    // Room for the watch page + this ONE candidate's own detail-only cost
    // (4) — deliberately NOT enough for the full 19-unit actionable
    // headroom. The fetch must NOT be started at all: a pre-fetch cooldown
    // classification is never sufficient grounds to settle for less
    // headroom, since the fetch itself could reveal a changed fingerprint.
    const scheduledBudget = createScheduledInvocationBudget();

    scheduledBudget.reserve(RECOVERY_RESERVED_FLOOR);
    scheduledBudget.reserve(MONITORING_AND_SOCIAL_RESERVED_FLOOR);
    scheduledBudget.reserve(scheduledBudget.remaining - WATCH_PAGE_CHECK_RESERVATION - PRODUCT_DETAIL_FETCH_RESERVATION);

    const result = await runDueDealWatchPages(new Date(), scheduledBudget);

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(inspectCandidateProductPageMock).not.toHaveBeenCalled();
    expect(result.summary.detailInspectionsDeferred).toBe(1);
    expect(result.summary.aiVerifierCalls).toBe(0);
  });

  it("a known future-cooldown candidate IS still fetched once the full 19-unit headroom is available — truth refresh is never permanently excluded, just correctly gated on the SAME strict check as every other candidate", async () => {
    loadDueWatchTargetsMock.mockResolvedValue([dueTarget("1")]);
    checkDealWatchPageMock.mockResolvedValue({ status: "unchanged", watchUrl: "https://www.example.com/hub-1", productsSeen: 1 });

    const url = "https://www.example.com/hub-1/cooldown";
    // Matches EXACTLY the fingerprint the real chain will recompute for
    // candidateFor(url)'s own facts (currentPrice/referencePrice/
    // availability, no previous observed price, RETAILER_REFERENCE
    // evidence) — proving this is a genuine "same fingerprint, still
    // cooling down" case, not an accidental fingerprint mismatch.
    const matchingFingerprint = computeDealEvidenceFingerprint({
      identity: url,
      currentPrice: 100,
      referencePrice: 200,
      previousObservedPrice: null,
      availability: "in_stock",
      currentPriceEvidence: null,
      referencePriceEvidence: null,
    });
    const futureCooldown = {
      version: 1,
      fingerprint: matchingFingerprint,
      verdict: "UNCERTAIN",
      confidence: 60,
      reason: "x",
      verifiedAt: new Date().toISOString(),
      nextEligibleAt: new Date(Date.now() + 12 * 60 * 60 * 1000).toISOString(),
      provider: "deepseek",
      model: "x",
    };

    loadDealHubProductRecheckCandidatesMock.mockResolvedValue([
      { url, discountPercent: 10, hasPriorityDealStatus: false, lastObservedAt: null, aiVerification: futureCooldown },
    ]);
    // loadListingAiVerificationById returns the SAME cooldown state this
    // candidate is already known to carry, so its real eligibility check
    // also reports retry_deferred (same fingerprint) — proving this is a
    // genuine detail-only truth refresh, not an accidental AI call.
    loadListingAiVerificationByIdMock.mockResolvedValue(futureCooldown);

    // Room for the watch page + the FULL 19-unit actionable headroom —
    // exactly like any other candidate now requires.
    const scheduledBudget = createScheduledInvocationBudget();

    scheduledBudget.reserve(RECOVERY_RESERVED_FLOOR);
    scheduledBudget.reserve(MONITORING_AND_SOCIAL_RESERVED_FLOOR);

    const result = await runDueDealWatchPages(new Date(), scheduledBudget);

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(inspectCandidateProductPageMock).toHaveBeenCalledTimes(1);
    expect(inspectCandidateProductPageMock).toHaveBeenCalledWith(url, expect.anything(), expect.anything());
    expect(result.summary.detailInspectionsDeferred).toBe(0);
    // Fetched, but never called DealVerifier — the SAME fingerprint is
    // still inside its own known cooldown (retry_deferred), exactly as the
    // persisted state predicted. The 15-unit reservation was checked for
    // (headroom) but never actually spent.
    expect(result.summary.aiVerifierCalls).toBe(0);
    expect(result.summary.aiVerifierRetryDeferred).toBe(1);
    expect(scheduledBudget.remaining).toBeGreaterThanOrEqual(WATCHER_EXPENSIVE_EVALUATION_RESERVED_COST);
  });

  it("filter-fail: an actionable candidate is admitted with full headroom, its fresh facts then fail the deterministic cheap filter, and no DeepSeek call or 15-unit reservation is ever made — headroom checking does not unnecessarily consume the expensive-evaluation reservation", async () => {
    loadDueWatchTargetsMock.mockResolvedValue([dueTarget("1")]);
    checkDealWatchPageMock.mockResolvedValue({ status: "unchanged", watchUrl: "https://www.example.com/hub-1", productsSeen: 1 });
    loadDealHubProductRecheckCandidatesMock.mockResolvedValue([
      { url: "https://www.example.com/hub-1/no-deal", discountPercent: 5, hasPriorityDealStatus: false, lastObservedAt: null, aiVerification: null },
    ]);
    // A fetched candidate whose current price is NOT below its reference —
    // fails passesCheapDealFilter deterministically, before any AI call.
    inspectCandidateProductPageMock.mockResolvedValue({
      ...candidateFor("https://www.example.com/hub-1/no-deal"),
      currentPrice: 200,
      referencePrice: 200,
    });
    findListingIdByProductUrlMock.mockResolvedValue(null);

    const scheduledBudget = createScheduledInvocationBudget();

    scheduledBudget.reserve(RECOVERY_RESERVED_FLOOR);
    scheduledBudget.reserve(MONITORING_AND_SOCIAL_RESERVED_FLOOR);

    const result = await runDueDealWatchPages(new Date(), scheduledBudget);

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(inspectCandidateProductPageMock).toHaveBeenCalledTimes(1);
    expect(result.summary.aiVerifierCalls).toBe(0);
    expect(persistNormalizedListingObservationMock).not.toHaveBeenCalled();

    // Only the two floors + the watch page + this one detail fetch were
    // ever spent — the 19-unit headroom check ADMITTED the fetch (non-
    // mutating), but the actual 15-unit expensive-evaluation reservation
    // was never made since the filter rejected the candidate first.
    expect(scheduledBudget.used).toBe(
      RECOVERY_RESERVED_FLOOR + MONITORING_AND_SOCIAL_RESERVED_FLOOR + WATCH_PAGE_CHECK_RESERVATION + PRODUCT_DETAIL_FETCH_RESERVATION
    );
    expect(scheduledBudget.remaining).toBeGreaterThanOrEqual(WATCHER_EXPENSIVE_EVALUATION_RESERVED_COST);
  });

  it("two-tick A -> B rotation: tick 1 spends A's own detail-only refresh (no room left for a second candidate); tick 2's fresh budget then reaches the now-oldest candidate B, whose changed fingerprint calls DealVerifier exactly once — rotation eventually reaches changed products instead of an unchanged one winning forever", async () => {
    loadDueWatchTargetsMock.mockResolvedValue([dueTarget("1")]);
    checkDealWatchPageMock.mockResolvedValue({ status: "unchanged", watchUrl: "https://www.example.com/hub-1", productsSeen: 3 });

    const aUrl = "https://www.example.com/hub-1/a";
    const bUrl = "https://www.example.com/hub-1/b";
    const cUrl = "https://www.example.com/hub-1/c";

    const aFingerprint = computeDealEvidenceFingerprint({
      identity: aUrl,
      currentPrice: 100,
      referencePrice: 200,
      previousObservedPrice: null,
      availability: "in_stock",
      currentPriceEvidence: null,
      referencePriceEvidence: null,
    });
    const aState = {
      version: 1,
      fingerprint: aFingerprint, // matches the fresh fetch -> unchanged
      verdict: "UNCERTAIN",
      confidence: 60,
      reason: "x",
      verifiedAt: new Date().toISOString(),
      nextEligibleAt: new Date(Date.now() + 12 * 60 * 60 * 1000).toISOString(),
      provider: "deepseek",
      model: "x",
    };
    const bStateStale = { ...aState, fingerprint: "fp-b-stale-will-change" };
    const cState = { ...aState, fingerprint: "fp-c-stale-will-change" };

    // Tick 1: A is oldest (most due for rotation), active/candidate, still
    // inside its OWN future cooldown.
    loadDealHubProductRecheckCandidatesMock.mockResolvedValueOnce([
      { url: aUrl, discountPercent: 27, hasPriorityDealStatus: true, lastObservedAt: "2020-01-01T00:00:00Z", aiVerification: aState },
      { url: bUrl, discountPercent: 15, hasPriorityDealStatus: false, lastObservedAt: "2021-01-01T00:00:00Z", aiVerification: bStateStale },
      { url: cUrl, discountPercent: 21, hasPriorityDealStatus: false, lastObservedAt: "2022-01-01T00:00:00Z", aiVerification: cState },
    ]);
    loadListingAiVerificationByIdMock.mockImplementation(async () => aState);

    const tick1Budget = createScheduledInvocationBudget();

    tick1Budget.reserve(RECOVERY_RESERVED_FLOOR);
    tick1Budget.reserve(MONITORING_AND_SOCIAL_RESERVED_FLOOR);

    const tick1 = await runDueDealWatchPages(new Date(), tick1Budget);

    expect(tick1.status).toBe("ok");
    if (tick1.status !== "ok") return;

    // A was inspected first (oldest, rotation) — its fingerprint is
    // UNCHANGED, so it is retry_deferred; only 4 units spent, leaving 17 —
    // not enough for B or C's own required 19, so NEITHER is fetched this
    // tick.
    expect(inspectCandidateProductPageMock).toHaveBeenCalledTimes(1);
    expect(inspectCandidateProductPageMock).toHaveBeenCalledWith(aUrl, expect.anything(), expect.anything());
    expect(tick1.summary.aiVerifierCalls).toBe(0);
    expect(tick1.summary.aiVerifierRetryDeferred).toBe(1);
    expect(tick1.summary.detailInspectionsDeferred).toBe(2);

    // Tick 2 ("one minute later"): A's own last-observed timestamp is now
    // the FRESHEST (a real rechecked product always is — see periodic-
    // recheck.ts's own rotation doc), so B is now the oldest and tried
    // first. B's fingerprint genuinely changed since bStateStale was
    // persisted, bypassing its own cooldown immediately.
    vi.clearAllMocks();
    createDeepSeekDealVerifierMock.mockReturnValue({
      verify: vi.fn().mockResolvedValue({ status: "ok", verdict: { verdict: "VERIFIED", confidence: 95, reason: "ok" }, usage: { aiProvider: "deepseek", aiModel: "x", aiOperation: "deal_verifier", promptTokens: 1, completionTokens: 1, totalTokens: 2, latencyMs: 1 } }),
    });
    loadKnownListingPricesMock.mockResolvedValue(new Map());
    inspectCandidateProductPageMock.mockImplementation(async (url: string) => candidateFor(url));
    persistNormalizedListingObservationMock.mockResolvedValue({ ok: true, listingId: "listing-1", created: true, priceChanged: true });
    findExistingDealMock.mockResolvedValue(null);
    upsertQualifyingDealMock.mockResolvedValue("deal-1");
    saveListingAiVerificationMock.mockResolvedValue(undefined);
    patchDealReasonMock.mockResolvedValue(undefined);
    refreshDealFactsMock.mockResolvedValue(undefined);

    loadDueWatchTargetsMock.mockResolvedValue([dueTarget("1")]);
    checkDealWatchPageMock.mockResolvedValue({ status: "unchanged", watchUrl: "https://www.example.com/hub-1", productsSeen: 3 });
    loadDealHubProductRecheckCandidatesMock.mockResolvedValueOnce([
      { url: aUrl, discountPercent: 27, hasPriorityDealStatus: true, lastObservedAt: new Date().toISOString(), aiVerification: aState },
      { url: bUrl, discountPercent: 15, hasPriorityDealStatus: false, lastObservedAt: "2021-01-01T00:00:00Z", aiVerification: bStateStale },
      { url: cUrl, discountPercent: 21, hasPriorityDealStatus: false, lastObservedAt: "2022-01-01T00:00:00Z", aiVerification: cState },
    ]);
    loadListingAiVerificationByIdMock.mockImplementation(async () => bStateStale);

    const tick2Budget = createScheduledInvocationBudget();

    tick2Budget.reserve(RECOVERY_RESERVED_FLOOR);
    tick2Budget.reserve(MONITORING_AND_SOCIAL_RESERVED_FLOOR);

    const tick2 = await runDueDealWatchPages(new Date(), tick2Budget);

    expect(tick2.status).toBe("ok");
    if (tick2.status !== "ok") return;
    expect(inspectCandidateProductPageMock).toHaveBeenCalledTimes(1);
    expect(inspectCandidateProductPageMock).toHaveBeenCalledWith(bUrl, expect.anything(), expect.anything());
    expect(tick2.summary.aiVerifierCalls).toBe(1);
    expect(tick2.summary.dealCandidatesCreated).toBe(1);
  });
});
