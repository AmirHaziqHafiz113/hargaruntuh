import { beforeEach, describe, expect, it, vi } from "vitest";

const {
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

vi.mock("@/ingestion/observe-listing", () => ({ persistNormalizedListingObservation: persistNormalizedListingObservationMock }));
vi.mock("./repository", () => ({
  findExistingDeal: findExistingDealMock,
  upsertQualifyingDeal: upsertQualifyingDealMock,
  expireDeal: expireDealMock,
}));
vi.mock("./website-repository", () => ({
  findListingIdByProductUrl: findListingIdByProductUrlMock,
  loadListingAiVerificationById: loadListingAiVerificationByIdMock,
  saveListingAiVerification: saveListingAiVerificationMock,
  patchDealReason: patchDealReasonMock,
  refreshDealFacts: refreshDealFactsMock,
}));

import { createVerifiedWebsiteDealCandidate, expireNonQualifyingWebsiteDeal } from "./website-candidate";
import type { AiVerificationState } from "./ai-verification-state";
import type { DealVerifier } from "@/ai/deal-verifier/types";
import { extractProductFromHtml } from "@/ingestion/adapters/web-crawl/extract";
import { normalizeRetailerCatalogItem } from "@/ingestion/adapters/web-crawl/normalize";
import { validateListing } from "@/ingestion/validation";
import { computeDealEvidenceFingerprint } from "@/watcher/deal-evidence-fingerprint";
import { createExpensiveEvaluationBudget } from "@/watcher/expensive-evaluation-budget";
import type { DealWatchRetailerContext, WatchProductCandidate } from "@/watcher/types";

const CONTEXT: DealWatchRetailerContext = {
  dataSourceId: "source-1",
  sourceSlug: "senheng-my",
  hostname: "www.senheng.com.my",
  marketplaceSlug: "senheng",
  merchantName: "Senheng",
  externalMerchantId: "senheng",
  retailerName: "Senheng",
};

const LISTING = {
  marketplaceSlug: "senheng",
  externalProductId: "p-1",
  title: "Samsung 65\" TV",
  externalMerchantId: "senheng",
  merchantName: "Senheng",
  currentPrice: 3199,
  originalPrice: 4999,
  currency: "MYR",
  productUrl: "https://www.senheng.com.my/product/samsung-65-tv",
};

function makeCandidate(overrides: Partial<WatchProductCandidate> = {}): WatchProductCandidate {
  return {
    externalProductId: "p-1",
    title: "Samsung 65\" TV",
    productUrl: "https://www.senheng.com.my/product/samsung-65-tv",
    currentPrice: 3199,
    referencePrice: 4999,
    currency: "MYR",
    availability: "in_stock",
    imageUrl: null,
    brand: "Samsung",
    provenanceWatchUrl: "https://www.senheng.com.my/hot-deals/",
    listing: LISTING,
    ...overrides,
  };
}

function fakeVerifier(result: Awaited<ReturnType<DealVerifier["verify"]>>): DealVerifier {
  return { verify: vi.fn().mockResolvedValue(result) };
}

const BASE_INPUT = {
  context: CONTEXT,
  provenanceWatchUrl: "https://www.senheng.com.my/hot-deals/",
  discountPercent: 36,
  savingsAmount: 1800,
  evidenceType: "RETAILER_REFERENCE" as const,
  previousObservedPrice: null,
  retailerDisplayedDiscountPercent: 36,
};

beforeEach(() => {
  vi.clearAllMocks();
  persistNormalizedListingObservationMock.mockResolvedValue({ ok: true, listingId: "listing-1", created: true, priceChanged: true });
  findExistingDealMock.mockResolvedValue(null);
  upsertQualifyingDealMock.mockResolvedValue("deal-1");
  findListingIdByProductUrlMock.mockResolvedValue("listing-1");
  // Cold start by default (no prior AI verification) — always eligible.
  loadListingAiVerificationByIdMock.mockResolvedValue(null);
  saveListingAiVerificationMock.mockResolvedValue(undefined);
  patchDealReasonMock.mockResolvedValue(undefined);
  refreshDealFactsMock.mockResolvedValue(undefined);
  expireDealMock.mockResolvedValue(undefined);
});

describe("createVerifiedWebsiteDealCandidate — no listing, no AI call at all", () => {
  it("returns no_listing and never calls the verifier when candidate.listing is null", async () => {
    const verifier = fakeVerifier({ status: "ok", verdict: { verdict: "VERIFIED", confidence: 95, reason: "ok" }, usage: { aiProvider: "deepseek", aiModel: "x", aiOperation: "deal_verifier", promptTokens: 1, completionTokens: 1, totalTokens: 2, latencyMs: 1 } });

    const result = await createVerifiedWebsiteDealCandidate({ ...BASE_INPUT, candidate: makeCandidate({ listing: null }), verifier });

    expect(result).toEqual({ status: "no_listing" });
    expect(verifier.verify).not.toHaveBeenCalled();
    expect(persistNormalizedListingObservationMock).not.toHaveBeenCalled();
  });
});

describe("createVerifiedWebsiteDealCandidate — VERIFIED + confident -> full pipeline, status always 'candidate'", () => {
  it("hands off through existing ingestion, upserts a candidate (never active), and patches AI metadata", async () => {
    const verifier = fakeVerifier({
      status: "ok",
      verdict: { verdict: "VERIFIED", confidence: 95, reason: "Large plausible reduction" },
      usage: { aiProvider: "deepseek", aiModel: "deepseek-v4-flash", aiOperation: "deal_verifier", promptTokens: 10, completionTokens: 5, totalTokens: 15, latencyMs: 100 },
    });

    const result = await createVerifiedWebsiteDealCandidate({ ...BASE_INPUT, candidate: makeCandidate(), verifier });

    expect(persistNormalizedListingObservationMock).toHaveBeenCalledWith(LISTING);
    expect(loadListingAiVerificationByIdMock).toHaveBeenCalledWith("listing-1");
    expect(saveListingAiVerificationMock).toHaveBeenCalledWith("listing-1", expect.objectContaining({ verdict: "VERIFIED", nextEligibleAt: null }));
    expect(upsertQualifyingDealMock).toHaveBeenCalledWith(
      expect.objectContaining({ listingId: "listing-1", status: "candidate", currentPrice: 3199, discountPercent: 36, savingsAmount: 1800 }),
      null
    );
    expect(patchDealReasonMock).toHaveBeenCalledWith(
      "deal-1",
      expect.objectContaining({
        evidenceType: "RETAILER_REFERENCE",
        eventType: "NEW_DEAL",
        aiVerifier: expect.objectContaining({ verdict: "VERIFIED", confidence: 95 }),
      })
    );
    expect(result).toEqual({ status: "candidate_upserted", dealId: "deal-1", eventType: "NEW_DEAL" });
  });

  it("never sets status to active, regardless of how strong the deal looks", async () => {
    const verifier = fakeVerifier({ status: "ok", verdict: { verdict: "VERIFIED", confidence: 100, reason: "ok" }, usage: { aiProvider: "deepseek", aiModel: "x", aiOperation: "deal_verifier", promptTokens: 1, completionTokens: 1, totalTokens: 2, latencyMs: 1 } });

    await createVerifiedWebsiteDealCandidate({ ...BASE_INPUT, candidate: makeCandidate(), verifier });

    const payload = upsertQualifyingDealMock.mock.calls[0][0];

    expect(payload.status).toBe("candidate");
  });
});

describe("createVerifiedWebsiteDealCandidate — referenceUsed is evidence-type aware (second-stage 'Price recovered' false-expiry root-cause fix)", () => {
  it("production regression: RETAILER_REFERENCE with a NON-NULL previousObservedPrice that merely equals currentPrice (no genuine historical drop) still stores the RETAILER's own referencePrice as deals.reference_price, never previousObservedPrice — this is exactly the production Haier washer shape (previousObservedPrice=2199=currentPrice, retailer reference=2999)", async () => {
    const verifier = fakeVerifier({
      status: "ok",
      verdict: { verdict: "VERIFIED", confidence: 90, reason: "ok" },
      usage: { aiProvider: "deepseek", aiModel: "x", aiOperation: "deal_verifier", promptTokens: 1, completionTokens: 1, totalTokens: 2, latencyMs: 1 },
    });

    await createVerifiedWebsiteDealCandidate({
      ...BASE_INPUT,
      evidenceType: "RETAILER_REFERENCE",
      // Cheapskit's own previously observed price — deliberately EQUAL to
      // currentPrice below (2199), i.e. genuinely NO historical drop; this
      // is exactly why deal-filter.ts's Path A did not qualify this
      // candidate, RETAILER_REFERENCE (Path B) did instead.
      previousObservedPrice: 2199,
      candidate: makeCandidate({ currentPrice: 2199, referencePrice: 2999 }),
      verifier,
    });

    const payload = upsertQualifyingDealMock.mock.calls[0][0];

    // The stored reference MUST be the retailer's own 2999 — using 2199
    // (previousObservedPrice) here would corrupt `deals.reference_price` to
    // a value <= currentPrice, silently pre-failing every later
    // re-verification pass.
    expect(payload.referencePrice).toBe(2999);
    expect(payload.currentPrice).toBe(2199);
  });

  it("OBSERVED_DROP still uses previousObservedPrice as the stored reference, never the retailer's own referencePrice — historical-drop semantics unchanged", async () => {
    const verifier = fakeVerifier({
      status: "ok",
      verdict: { verdict: "VERIFIED", confidence: 90, reason: "ok" },
      usage: { aiProvider: "deepseek", aiModel: "x", aiOperation: "deal_verifier", promptTokens: 1, completionTokens: 1, totalTokens: 2, latencyMs: 1 },
    });

    await createVerifiedWebsiteDealCandidate({
      ...BASE_INPUT,
      evidenceType: "OBSERVED_DROP",
      previousObservedPrice: 2999,
      // A wildly different retailer-declared reference — must have zero
      // effect on the stored reference for an OBSERVED_DROP candidate.
      candidate: makeCandidate({ currentPrice: 2199, referencePrice: 5000 }),
      verifier,
    });

    const payload = upsertQualifyingDealMock.mock.calls[0][0];

    expect(payload.referencePrice).toBe(2999);
  });

  it("active-refresh path: RETAILER_REFERENCE also stores the retailer's own referencePrice via refreshDealFacts, never a same-tick previousObservedPrice equal to currentPrice", async () => {
    findExistingDealMock.mockResolvedValue({ id: "deal-1", status: "active", managementSource: "automated", startsAt: "2026-01-01T00:00:00Z" });
    const verifier = fakeVerifier({
      status: "ok",
      verdict: { verdict: "VERIFIED", confidence: 90, reason: "ok" },
      usage: { aiProvider: "deepseek", aiModel: "x", aiOperation: "deal_verifier", promptTokens: 1, completionTokens: 1, totalTokens: 2, latencyMs: 1 },
    });

    await createVerifiedWebsiteDealCandidate({
      ...BASE_INPUT,
      evidenceType: "RETAILER_REFERENCE",
      previousObservedPrice: 2199,
      candidate: makeCandidate({ currentPrice: 2199, referencePrice: 2999 }),
      verifier,
    });

    expect(refreshDealFactsMock).toHaveBeenCalledWith("deal-1", expect.objectContaining({ referencePrice: 2999 }));
  });
});

describe("createVerifiedWebsiteDealCandidate — verifier input carries real evidence provenance (Part 4/15)", () => {
  it("passes the exact Senheng-shaped structured evidence through to the verifier untouched", async () => {
    const verifier = fakeVerifier({
      status: "ok",
      verdict: { verdict: "VERIFIED", confidence: 95, reason: "ok" },
      usage: { aiProvider: "deepseek", aiModel: "x", aiOperation: "deal_verifier", promptTokens: 1, completionTokens: 1, totalTokens: 2, latencyMs: 1 },
    });
    const candidate = makeCandidate({
      currentPrice: 3199,
      referencePrice: 4999,
      currency: "MYR",
      currentPriceEvidence: "SCHEMA_ORG_PRICE_SPECIFICATION",
      referencePriceEvidence: "SCHEMA_ORG_LIST_PRICE",
    });

    await createVerifiedWebsiteDealCandidate({ ...BASE_INPUT, candidate, verifier });

    expect(verifier.verify).toHaveBeenCalledWith(
      expect.objectContaining({
        currentPrice: 3199,
        currentPriceEvidence: "SCHEMA_ORG_PRICE_SPECIFICATION",
        referencePrice: 4999,
        referencePriceEvidence: "SCHEMA_ORG_LIST_PRICE",
        currency: "MYR",
        availability: "in_stock",
        evidence: expect.objectContaining({ appearedOnValidatedDealHub: true }),
      })
    );
  });

  it("overrides referencePriceEvidence to PREVIOUS_OBSERVED_PRICE for Path A (OBSERVED_DROP) candidates", async () => {
    const verifier = fakeVerifier({
      status: "ok",
      verdict: { verdict: "VERIFIED", confidence: 95, reason: "ok" },
      usage: { aiProvider: "deepseek", aiModel: "x", aiOperation: "deal_verifier", promptTokens: 1, completionTokens: 1, totalTokens: 2, latencyMs: 1 },
    });
    const candidate = makeCandidate({ referencePrice: null, referencePriceEvidence: null });

    await createVerifiedWebsiteDealCandidate({
      ...BASE_INPUT,
      evidenceType: "OBSERVED_DROP",
      previousObservedPrice: 4999,
      candidate,
      verifier,
    });

    expect(verifier.verify).toHaveBeenCalledWith(expect.objectContaining({ referencePriceEvidence: "PREVIOUS_OBSERVED_PRICE" }));
  });

  it("threads the deterministic evidenceType into the verifier input — CODE decides, never left for AI to infer", async () => {
    const verifier = fakeVerifier({
      status: "ok",
      verdict: { verdict: "VERIFIED", confidence: 90, reason: "ok" },
      usage: { aiProvider: "deepseek", aiModel: "x", aiOperation: "deal_verifier", promptTokens: 1, completionTokens: 1, totalTokens: 2, latencyMs: 1 },
    });

    await createVerifiedWebsiteDealCandidate({ ...BASE_INPUT, evidenceType: "RETAILER_REFERENCE", candidate: makeCandidate(), verifier });

    expect(verifier.verify).toHaveBeenCalledWith(expect.objectContaining({ evidenceType: "RETAILER_REFERENCE" }));
  });

  it("production regression: for evidenceType=RETAILER_REFERENCE, previousObservedPrice is withheld (null) from the verifier input even when it genuinely equals currentPrice — the exact production shape that was misread as disqualifying", async () => {
    const verifier = fakeVerifier({
      status: "ok",
      verdict: { verdict: "VERIFIED", confidence: 90, reason: "ok" },
      usage: { aiProvider: "deepseek", aiModel: "x", aiOperation: "deal_verifier", promptTokens: 1, completionTokens: 1, totalTokens: 2, latencyMs: 1 },
    });

    await createVerifiedWebsiteDealCandidate({
      ...BASE_INPUT,
      evidenceType: "RETAILER_REFERENCE",
      // Cheapskit's own previously observed price — deliberately EQUAL to
      // currentPrice (2199), exactly the production Haier washer shape.
      previousObservedPrice: 2199,
      candidate: makeCandidate({ currentPrice: 2199, referencePrice: 2999 }),
      verifier,
    });

    const verifierInput = (verifier.verify as ReturnType<typeof vi.fn>).mock.calls[0][0];

    expect(verifierInput.previousObservedPrice).toBeNull();
    expect(verifierInput.evidence.previousPriceObserved).toBe(false);
    expect(verifierInput.evidenceType).toBe("RETAILER_REFERENCE");
    expect(verifierInput.currentPrice).toBe(2199);
    expect(verifierInput.referencePrice).toBe(2999);
  });

  it("OBSERVED_DROP still sends the real previousObservedPrice to the verifier — that evidence type's own qualification basis is unchanged", async () => {
    const verifier = fakeVerifier({
      status: "ok",
      verdict: { verdict: "VERIFIED", confidence: 90, reason: "ok" },
      usage: { aiProvider: "deepseek", aiModel: "x", aiOperation: "deal_verifier", promptTokens: 1, completionTokens: 1, totalTokens: 2, latencyMs: 1 },
    });
    const candidate = makeCandidate({ referencePrice: null, referencePriceEvidence: null });

    await createVerifiedWebsiteDealCandidate({
      ...BASE_INPUT,
      evidenceType: "OBSERVED_DROP",
      previousObservedPrice: 4999,
      candidate,
      verifier,
    });

    expect(verifier.verify).toHaveBeenCalledWith(
      expect.objectContaining({ evidenceType: "OBSERVED_DROP", previousObservedPrice: 4999 })
    );
  });

  it("never corrupts or loses Cheapskit's real historical previousObservedPrice: the fingerprint and the persisted deal.reason both still use the REAL value even when the verifier input withholds it", async () => {
    const verifier = fakeVerifier({
      status: "ok",
      verdict: { verdict: "VERIFIED", confidence: 90, reason: "ok" },
      usage: { aiProvider: "deepseek", aiModel: "x", aiOperation: "deal_verifier", promptTokens: 1, completionTokens: 1, totalTokens: 2, latencyMs: 1 },
    });

    await createVerifiedWebsiteDealCandidate({
      ...BASE_INPUT,
      evidenceType: "RETAILER_REFERENCE",
      previousObservedPrice: 2199,
      candidate: makeCandidate({ currentPrice: 2199, referencePrice: 2999 }),
      verifier,
    });

    // The verifier's own input withholds it (previous test)...
    const verifierInput = (verifier.verify as ReturnType<typeof vi.fn>).mock.calls[0][0];

    expect(verifierInput.previousObservedPrice).toBeNull();

    // ...but the REAL value is still recorded in the deal's own persisted
    // reason (deals.reason.previousObservedPrice) — nothing is deleted or
    // corrupted, only withheld from the AI call that never needed it.
    expect(patchDealReasonMock).toHaveBeenCalledWith(
      "deal-1",
      expect.objectContaining({ previousObservedPrice: 2199 })
    );
  });
});

describe("createVerifiedWebsiteDealCandidate — bounded [deal-verifier] decision sample (observability follow-up Part 2)", () => {
  it("logs a decision sample when the budget allows it", async () => {
    const verifier = fakeVerifier({
      status: "ok",
      verdict: { verdict: "UNCERTAIN", confidence: 40, reason: "insufficient evidence" },
      usage: { aiProvider: "deepseek", aiModel: "x", aiOperation: "deal_verifier", promptTokens: 1, completionTokens: 1, totalTokens: 2, latencyMs: 1 },
    });
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const verifierDecisionBudget = { canSample: () => true, recordSample: vi.fn() };

    await createVerifiedWebsiteDealCandidate({ ...BASE_INPUT, candidate: makeCandidate(), verifier, verifierDecisionBudget });

    expect(logSpy).toHaveBeenCalledWith(
      "[deal-verifier] decision",
      expect.objectContaining({ title: "Samsung 65\" TV", verdict: "UNCERTAIN", confidence: 40, reason: "insufficient evidence" })
    );
    expect(verifierDecisionBudget.recordSample).toHaveBeenCalledTimes(1);

    logSpy.mockRestore();
  });

  it("never logs when the budget is exhausted", async () => {
    const verifier = fakeVerifier({ status: "ok", verdict: { verdict: "UNCERTAIN", confidence: 40, reason: "x" }, usage: { aiProvider: "deepseek", aiModel: "x", aiOperation: "deal_verifier", promptTokens: 1, completionTokens: 1, totalTokens: 2, latencyMs: 1 } });
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const verifierDecisionBudget = { canSample: () => false, recordSample: vi.fn() };

    await createVerifiedWebsiteDealCandidate({ ...BASE_INPUT, candidate: makeCandidate(), verifier, verifierDecisionBudget });

    expect(logSpy).not.toHaveBeenCalledWith("[deal-verifier] decision", expect.anything());
    expect(verifierDecisionBudget.recordSample).not.toHaveBeenCalled();

    logSpy.mockRestore();
  });

  it("omitting the budget never logs and never throws", async () => {
    const verifier = fakeVerifier({ status: "ok", verdict: { verdict: "VERIFIED", confidence: 95, reason: "ok" }, usage: { aiProvider: "deepseek", aiModel: "x", aiOperation: "deal_verifier", promptTokens: 1, completionTokens: 1, totalTokens: 2, latencyMs: 1 } });
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);

    await expect(createVerifiedWebsiteDealCandidate({ ...BASE_INPUT, candidate: makeCandidate(), verifier })).resolves.toBeDefined();
    expect(logSpy).not.toHaveBeenCalledWith("[deal-verifier] decision", expect.anything());

    logSpy.mockRestore();
  });
});

describe("createVerifiedWebsiteDealCandidate — eventType derivation", () => {
  it("PRICE_DROP when an existing candidate/active deal is found for the listing", async () => {
    findExistingDealMock.mockResolvedValue({ id: "deal-old", status: "candidate", startsAt: "2026-01-01T00:00:00.000Z", managementSource: "automated" });
    const verifier = fakeVerifier({ status: "ok", verdict: { verdict: "VERIFIED", confidence: 90, reason: "ok" }, usage: { aiProvider: "deepseek", aiModel: "x", aiOperation: "deal_verifier", promptTokens: 1, completionTokens: 1, totalTokens: 2, latencyMs: 1 } });

    const result = await createVerifiedWebsiteDealCandidate({ ...BASE_INPUT, candidate: makeCandidate(), verifier });

    expect(result).toMatchObject({ eventType: "PRICE_DROP" });
  });

  it("REACTIVATION when no existing deal but a previous price was observed", async () => {
    const verifier = fakeVerifier({ status: "ok", verdict: { verdict: "VERIFIED", confidence: 90, reason: "ok" }, usage: { aiProvider: "deepseek", aiModel: "x", aiOperation: "deal_verifier", promptTokens: 1, completionTokens: 1, totalTokens: 2, latencyMs: 1 } });

    const result = await createVerifiedWebsiteDealCandidate({ ...BASE_INPUT, previousObservedPrice: 4999, candidate: makeCandidate(), verifier });

    expect(result).toMatchObject({ eventType: "REACTIVATION" });
  });

  it("NEW_DEAL when neither an existing deal nor a previous price exists", async () => {
    const verifier = fakeVerifier({ status: "ok", verdict: { verdict: "VERIFIED", confidence: 90, reason: "ok" }, usage: { aiProvider: "deepseek", aiModel: "x", aiOperation: "deal_verifier", promptTokens: 1, completionTokens: 1, totalTokens: 2, latencyMs: 1 } });

    const result = await createVerifiedWebsiteDealCandidate({ ...BASE_INPUT, candidate: makeCandidate(), verifier });

    expect(result).toMatchObject({ eventType: "NEW_DEAL" });
  });
});

describe("createVerifiedWebsiteDealCandidate — not verified: facts still persisted, but zero deal-row writes (Part 6/7/8/14/17)", () => {
  it("UNCERTAIN still hands off to ingestion (facts persisted) but never creates a deal", async () => {
    const verifier = fakeVerifier({ status: "ok", verdict: { verdict: "UNCERTAIN", confidence: 40, reason: "insufficient evidence" }, usage: { aiProvider: "deepseek", aiModel: "x", aiOperation: "deal_verifier", promptTokens: 1, completionTokens: 1, totalTokens: 2, latencyMs: 1 } });

    const result = await createVerifiedWebsiteDealCandidate({ ...BASE_INPUT, candidate: makeCandidate(), verifier });

    expect(result).toEqual({ status: "not_verified", verdict: "UNCERTAIN", confidence: 40, reason: "insufficient evidence" });
    expect(persistNormalizedListingObservationMock).toHaveBeenCalledWith(LISTING);
    expect(upsertQualifyingDealMock).not.toHaveBeenCalled();
  });

  it("INVALID still hands off to ingestion but never creates a deal", async () => {
    const verifier = fakeVerifier({ status: "ok", verdict: { verdict: "INVALID", confidence: 90, reason: "misleading" }, usage: { aiProvider: "deepseek", aiModel: "x", aiOperation: "deal_verifier", promptTokens: 1, completionTokens: 1, totalTokens: 2, latencyMs: 1 } });

    const result = await createVerifiedWebsiteDealCandidate({ ...BASE_INPUT, candidate: makeCandidate(), verifier });

    expect(result.status).toBe("not_verified");
    expect(persistNormalizedListingObservationMock).toHaveBeenCalledWith(LISTING);
    expect(upsertQualifyingDealMock).not.toHaveBeenCalled();
  });

  it("VERIFIED but below the confidence threshold still hands off but never creates a deal", async () => {
    const verifier = fakeVerifier({ status: "ok", verdict: { verdict: "VERIFIED", confidence: 50, reason: "weak evidence" }, usage: { aiProvider: "deepseek", aiModel: "x", aiOperation: "deal_verifier", promptTokens: 1, completionTokens: 1, totalTokens: 2, latencyMs: 1 } });

    const result = await createVerifiedWebsiteDealCandidate({ ...BASE_INPUT, candidate: makeCandidate(), verifier });

    expect(result.status).toBe("not_verified");
    expect(persistNormalizedListingObservationMock).toHaveBeenCalledWith(LISTING);
    expect(upsertQualifyingDealMock).not.toHaveBeenCalled();
  });
});

describe("createVerifiedWebsiteDealCandidate — AI unavailable degrades gracefully (Part 14)", () => {
  it("not_configured -> ai_unavailable, but facts were already persisted before the AI call", async () => {
    const verifier = fakeVerifier({ status: "not_configured" });

    const result = await createVerifiedWebsiteDealCandidate({ ...BASE_INPUT, candidate: makeCandidate(), verifier });

    expect(result).toEqual({ status: "ai_unavailable", reason: "not_configured" });
    expect(persistNormalizedListingObservationMock).toHaveBeenCalledWith(LISTING);
    expect(upsertQualifyingDealMock).not.toHaveBeenCalled();
  });

  it("unavailable (timeout/429/etc) -> ai_unavailable, but facts were already persisted before the AI call", async () => {
    const verifier = fakeVerifier({ status: "unavailable", reason: "timeout" });

    const result = await createVerifiedWebsiteDealCandidate({ ...BASE_INPUT, candidate: makeCandidate(), verifier });

    expect(result).toEqual({ status: "ai_unavailable", reason: "timeout" });
    expect(persistNormalizedListingObservationMock).toHaveBeenCalledWith(LISTING);
    expect(upsertQualifyingDealMock).not.toHaveBeenCalled();
  });
});

describe("createVerifiedWebsiteDealCandidate — manual takeover respected (never overwritten)", () => {
  it("returns manual_takeover and never calls upsertQualifyingDeal", async () => {
    findExistingDealMock.mockResolvedValue({ id: "deal-manual", status: "active", startsAt: "2026-01-01T00:00:00.000Z", managementSource: "manual" });
    const verifier = fakeVerifier({ status: "ok", verdict: { verdict: "VERIFIED", confidence: 95, reason: "ok" }, usage: { aiProvider: "deepseek", aiModel: "x", aiOperation: "deal_verifier", promptTokens: 1, completionTokens: 1, totalTokens: 2, latencyMs: 1 } });

    const result = await createVerifiedWebsiteDealCandidate({ ...BASE_INPUT, candidate: makeCandidate(), verifier });

    expect(result).toEqual({ status: "manual_takeover" });
    expect(upsertQualifyingDealMock).not.toHaveBeenCalled();
  });
});

describe("createVerifiedWebsiteDealCandidate — active deal revalidation (Step 1 Part 21)", () => {
  it("refreshes an already-active deal's facts in place — never downgrades it back to candidate, never resets its score", async () => {
    findExistingDealMock.mockResolvedValue({ id: "deal-active-1", status: "active", startsAt: "2026-01-01T00:00:00.000Z", managementSource: "automated" });
    const verifier = fakeVerifier({ status: "ok", verdict: { verdict: "VERIFIED", confidence: 95, reason: "still a real drop" }, usage: { aiProvider: "deepseek", aiModel: "x", aiOperation: "deal_verifier", promptTokens: 1, completionTokens: 1, totalTokens: 2, latencyMs: 1 } });

    const result = await createVerifiedWebsiteDealCandidate({ ...BASE_INPUT, candidate: makeCandidate({ currentPrice: 2999 }), verifier });

    expect(result).toEqual({ status: "active_refreshed", dealId: "deal-active-1" });
    expect(upsertQualifyingDealMock).not.toHaveBeenCalled();
    expect(refreshDealFactsMock).toHaveBeenCalledWith(
      "deal-active-1",
      expect.objectContaining({ currentPrice: 2999, discountPercent: 36, savingsAmount: 1800 })
    );
    // refreshDealFacts is called WITHOUT a score key at all — never resets the Judge's own score.
    expect(refreshDealFactsMock.mock.calls[0][1]).not.toHaveProperty("score");
    expect(patchDealReasonMock).toHaveBeenCalledWith(
      "deal-active-1",
      expect.objectContaining({ eventType: "PRICE_DROP", aiVerifier: expect.objectContaining({ verdict: "VERIFIED" }) })
    );
  });
});

// -----------------------------------------------------------------------------
// Verifier-hardening follow-up 2 — listings.ai_verification persistence/dedupe
// -----------------------------------------------------------------------------

function fingerprintFor(
  candidate: WatchProductCandidate,
  evidenceType: "OBSERVED_DROP" | "RETAILER_REFERENCE",
  previousObservedPrice: number | null = null
): string {
  const referencePriceEvidence = evidenceType === "OBSERVED_DROP" ? "PREVIOUS_OBSERVED_PRICE" : (candidate.referencePriceEvidence ?? null);

  return computeDealEvidenceFingerprint({
    identity: candidate.productUrl,
    currentPrice: candidate.currentPrice,
    referencePrice: candidate.referencePrice,
    previousObservedPrice,
    availability: candidate.availability,
    currentPriceEvidence: candidate.currentPriceEvidence ?? null,
    referencePriceEvidence,
  });
}

const T0 = new Date("2026-09-03T00:00:00.000Z");

describe("Verifier-hardening follow-up 2 — Test 1: UNCERTAIN cooldown", () => {
  it("persists nextEligibleAt ~12h out, defers the SAME evidence before it, and calls again once it elapses", async () => {
    const candidate = makeCandidate({ currentPriceEvidence: "SCHEMA_ORG_PRICE_SPECIFICATION", referencePriceEvidence: "SCHEMA_ORG_LIST_PRICE" });
    const fp = fingerprintFor(candidate, "RETAILER_REFERENCE");
    const verifier = fakeVerifier({
      status: "ok",
      verdict: { verdict: "UNCERTAIN", confidence: 70, reason: "ambiguous" },
      usage: { aiProvider: "deepseek", aiModel: "deepseek-v4-flash", aiOperation: "deal_verifier", promptTokens: 1, completionTokens: 1, totalTokens: 2, latencyMs: 1 },
    });

    const result = await createVerifiedWebsiteDealCandidate({ ...BASE_INPUT, candidate, verifier, now: T0 });

    expect(result.status).toBe("not_verified");
    expect(saveListingAiVerificationMock).toHaveBeenCalledWith("listing-1", expect.objectContaining({ fingerprint: fp, verdict: "UNCERTAIN", confidence: 70 }));

    const persisted = saveListingAiVerificationMock.mock.calls[0][1] as AiVerificationState;

    expect(persisted.nextEligibleAt).not.toBeNull();
    expect(new Date(persisted.nextEligibleAt!).getTime() - T0.getTime()).toBe(12 * 60 * 60 * 1000);

    // Next minute: exact same evidence -> deferred, ZERO AI calls.
    loadListingAiVerificationByIdMock.mockResolvedValue(persisted);
    const neverCalled: DealVerifier = { verify: vi.fn() };
    const oneMinuteLater = new Date(T0.getTime() + 60_000);

    const deferred = await createVerifiedWebsiteDealCandidate({ ...BASE_INPUT, candidate, verifier: neverCalled, now: oneMinuteLater });

    expect(deferred).toEqual({ status: "retry_deferred", nextEligibleAt: persisted.nextEligibleAt });
    expect(neverCalled.verify).not.toHaveBeenCalled();

    // After the cooldown elapses: same evidence, called again exactly once.
    const afterCooldown = new Date(new Date(persisted.nextEligibleAt!).getTime() + 1000);
    const verifierAgain = fakeVerifier({
      status: "ok",
      verdict: { verdict: "VERIFIED", confidence: 95, reason: "ok" },
      usage: { aiProvider: "deepseek", aiModel: "x", aiOperation: "deal_verifier", promptTokens: 1, completionTokens: 1, totalTokens: 2, latencyMs: 1 },
    });

    const retried = await createVerifiedWebsiteDealCandidate({ ...BASE_INPUT, candidate, verifier: verifierAgain, now: afterCooldown });

    expect(verifierAgain.verify).toHaveBeenCalledTimes(1);
    expect(retried.status).toBe("candidate_upserted");
  });
});

describe("Verifier-hardening follow-up 2 — Test 2: changed facts bypass cooldown", () => {
  it("calls the verifier immediately once the price changes, even mid-cooldown", async () => {
    const priorFingerprint = fingerprintFor(makeCandidate({ currentPrice: 3199, referencePrice: 4999 }), "RETAILER_REFERENCE");

    loadListingAiVerificationByIdMock.mockResolvedValue({
      version: 1,
      fingerprint: priorFingerprint,
      verdict: "UNCERTAIN",
      confidence: 60,
      reason: "x",
      verifiedAt: T0.toISOString(),
      nextEligibleAt: new Date(T0.getTime() + 12 * 60 * 60 * 1000).toISOString(),
      provider: "deepseek",
      model: "deepseek-v4-flash",
    });

    const changedCandidate = makeCandidate({ currentPrice: 2999, referencePrice: 4999 });
    const verifier = fakeVerifier({
      status: "ok",
      verdict: { verdict: "VERIFIED", confidence: 95, reason: "ok" },
      usage: { aiProvider: "deepseek", aiModel: "x", aiOperation: "deal_verifier", promptTokens: 1, completionTokens: 1, totalTokens: 2, latencyMs: 1 },
    });
    const fiveMinutesLater = new Date(T0.getTime() + 5 * 60_000);

    const result = await createVerifiedWebsiteDealCandidate({ ...BASE_INPUT, candidate: changedCandidate, verifier, now: fiveMinutesLater });

    expect(verifier.verify).toHaveBeenCalledTimes(1);
    expect(result.status).toBe("candidate_upserted");
  });
});

describe("Verifier-hardening follow-up 2 — Test 3: AI transport failure", () => {
  it("persists AI_UNAVAILABLE with a ~15m cooldown, defers same evidence, then retries after it elapses", async () => {
    const candidate = makeCandidate();
    const verifier = fakeVerifier({ status: "unavailable", reason: "timeout" });

    const result = await createVerifiedWebsiteDealCandidate({ ...BASE_INPUT, candidate, verifier, now: T0 });

    expect(result).toEqual({ status: "ai_unavailable", reason: "timeout" });
    expect(saveListingAiVerificationMock).toHaveBeenCalledWith("listing-1", expect.objectContaining({ verdict: "AI_UNAVAILABLE" }));

    const persisted = saveListingAiVerificationMock.mock.calls[0][1] as AiVerificationState;

    expect(new Date(persisted.nextEligibleAt!).getTime() - T0.getTime()).toBe(15 * 60 * 1000);

    loadListingAiVerificationByIdMock.mockResolvedValue(persisted);
    const neverCalled: DealVerifier = { verify: vi.fn() };
    const oneMinuteLater = new Date(T0.getTime() + 60_000);

    const deferred = await createVerifiedWebsiteDealCandidate({ ...BASE_INPUT, candidate, verifier: neverCalled, now: oneMinuteLater });

    expect(deferred.status).toBe("retry_deferred");
    expect(neverCalled.verify).not.toHaveBeenCalled();

    const afterCooldown = new Date(new Date(persisted.nextEligibleAt!).getTime() + 1000);
    const verifierAgain = fakeVerifier({ status: "ok", verdict: { verdict: "UNCERTAIN", confidence: 40, reason: "x" }, usage: { aiProvider: "deepseek", aiModel: "x", aiOperation: "deal_verifier", promptTokens: 1, completionTokens: 1, totalTokens: 2, latencyMs: 1 } });

    const retried = await createVerifiedWebsiteDealCandidate({ ...BASE_INPUT, candidate, verifier: verifierAgain, now: afterCooldown });

    expect(verifierAgain.verify).toHaveBeenCalledTimes(1);
    expect(retried.status).toBe("not_verified");
  });
});

describe("Verifier-hardening follow-up 2 — Test 4: INVALID", () => {
  it("persists a ~24h cooldown for INVALID, defers same evidence, retries immediately on changed evidence", async () => {
    const candidate = makeCandidate();
    const verifier = fakeVerifier({
      status: "ok",
      verdict: { verdict: "INVALID", confidence: 90, reason: "misleading" },
      usage: { aiProvider: "deepseek", aiModel: "x", aiOperation: "deal_verifier", promptTokens: 1, completionTokens: 1, totalTokens: 2, latencyMs: 1 },
    });

    await createVerifiedWebsiteDealCandidate({ ...BASE_INPUT, candidate, verifier, now: T0 });

    const persisted = saveListingAiVerificationMock.mock.calls[0][1] as AiVerificationState;

    expect(persisted.verdict).toBe("INVALID");
    expect(new Date(persisted.nextEligibleAt!).getTime() - T0.getTime()).toBe(24 * 60 * 60 * 1000);

    // Same evidence, before cooldown -> zero AI.
    loadListingAiVerificationByIdMock.mockResolvedValue(persisted);
    const neverCalled: DealVerifier = { verify: vi.fn() };

    await createVerifiedWebsiteDealCandidate({ ...BASE_INPUT, candidate, verifier: neverCalled, now: new Date(T0.getTime() + 60_000) });
    expect(neverCalled.verify).not.toHaveBeenCalled();

    // Changed evidence -> immediate retry, never permanently blacklisted.
    const changedCandidate = makeCandidate({ currentPrice: 2999 });
    const verifierAgain = fakeVerifier({
      status: "ok",
      verdict: { verdict: "VERIFIED", confidence: 95, reason: "ok" },
      usage: { aiProvider: "deepseek", aiModel: "x", aiOperation: "deal_verifier", promptTokens: 1, completionTokens: 1, totalTokens: 2, latencyMs: 1 },
    });

    const retried = await createVerifiedWebsiteDealCandidate({ ...BASE_INPUT, candidate: changedCandidate, verifier: verifierAgain, now: new Date(T0.getTime() + 60_000) });

    expect(verifierAgain.verify).toHaveBeenCalledTimes(1);
    expect(retried.status).toBe("candidate_upserted");
  });
});

describe("Verifier-hardening follow-up 2 — Test 5: VERIFIED same-evidence is never re-verified", () => {
  it("skips the verifier call once a fingerprint is already VERIFIED, without touching candidate/active lifecycle", async () => {
    const candidate = makeCandidate();
    const fp = fingerprintFor(candidate, "RETAILER_REFERENCE");

    loadListingAiVerificationByIdMock.mockResolvedValue({
      version: 1,
      fingerprint: fp,
      verdict: "VERIFIED",
      confidence: 95,
      reason: "ok",
      verifiedAt: T0.toISOString(),
      nextEligibleAt: null,
      provider: "deepseek",
      model: "deepseek-v4-flash",
    });

    const neverCalled: DealVerifier = { verify: vi.fn() };

    const result = await createVerifiedWebsiteDealCandidate({ ...BASE_INPUT, candidate, verifier: neverCalled, now: new Date(T0.getTime() + 60_000) });

    expect(result).toEqual({ status: "skipped_unchanged" });
    expect(neverCalled.verify).not.toHaveBeenCalled();
    expect(upsertQualifyingDealMock).not.toHaveBeenCalled();
    expect(saveListingAiVerificationMock).not.toHaveBeenCalled();
  });
});

describe("Verifier-hardening follow-up 2 — Test 6: evidence-type change makes an already-VERIFIED listing eligible again", () => {
  it("changes the fingerprint (and re-triggers eligibility) when only the evidence TYPE changes, prices staying identical", async () => {
    const htmlEvidenceCandidate = makeCandidate({ currentPriceEvidence: "HTML_PRODUCT_PRICE", referencePriceEvidence: "HTML_STRIKETHROUGH_PRICE" });
    const schemaEvidenceCandidate = makeCandidate({ currentPriceEvidence: "SCHEMA_ORG_PRICE_SPECIFICATION", referencePriceEvidence: "SCHEMA_ORG_LIST_PRICE" });

    expect(fingerprintFor(htmlEvidenceCandidate, "RETAILER_REFERENCE")).not.toBe(fingerprintFor(schemaEvidenceCandidate, "RETAILER_REFERENCE"));

    loadListingAiVerificationByIdMock.mockResolvedValue({
      version: 1,
      fingerprint: fingerprintFor(htmlEvidenceCandidate, "RETAILER_REFERENCE"),
      verdict: "VERIFIED",
      confidence: 95,
      reason: "ok",
      verifiedAt: T0.toISOString(),
      nextEligibleAt: null,
      provider: "deepseek",
      model: "deepseek-v4-flash",
    });

    const verifier = fakeVerifier({
      status: "ok",
      verdict: { verdict: "VERIFIED", confidence: 95, reason: "ok" },
      usage: { aiProvider: "deepseek", aiModel: "x", aiOperation: "deal_verifier", promptTokens: 1, completionTokens: 1, totalTokens: 2, latencyMs: 1 },
    });

    const result = await createVerifiedWebsiteDealCandidate({ ...BASE_INPUT, candidate: schemaEvidenceCandidate, verifier, now: new Date(T0.getTime() + 60_000) });

    expect(verifier.verify).toHaveBeenCalledTimes(1);
    expect(result.status).toBe("candidate_upserted");
  });
});

describe("expireNonQualifyingWebsiteDeal — deterministic, no AI (Step 1 Part 21/23)", () => {
  it("expires an existing automated candidate/active deal", async () => {
    findListingIdByProductUrlMock.mockResolvedValue("listing-1");
    findExistingDealMock.mockResolvedValue({ id: "deal-1", status: "active", startsAt: "2026-01-01T00:00:00.000Z", managementSource: "automated" });

    const result = await expireNonQualifyingWebsiteDeal("https://www.senheng.com.my/product/samsung-65-tv");

    expect(result).toBe("expired");
    expect(expireDealMock).toHaveBeenCalledWith(expect.objectContaining({ id: "deal-1", managementSource: "automated" }));
  });

  it("is a no-op ('no_deal') when the listing was never ingested at all", async () => {
    findListingIdByProductUrlMock.mockResolvedValue(null);

    const result = await expireNonQualifyingWebsiteDeal("https://www.senheng.com.my/product/never-seen");

    expect(result).toBe("not_found");
    expect(expireDealMock).not.toHaveBeenCalled();
  });

  it("is a no-op ('no_deal') when the listing exists but has no candidate/active deal", async () => {
    findListingIdByProductUrlMock.mockResolvedValue("listing-1");
    findExistingDealMock.mockResolvedValue(null);

    const result = await expireNonQualifyingWebsiteDeal("https://www.senheng.com.my/product/samsung-65-tv");

    expect(result).toBe("no_deal");
    expect(expireDealMock).not.toHaveBeenCalled();
  });

  it("never touches a manually-managed deal", async () => {
    findListingIdByProductUrlMock.mockResolvedValue("listing-1");
    findExistingDealMock.mockResolvedValue({ id: "deal-1", status: "active", startsAt: "2026-01-01T00:00:00.000Z", managementSource: "manual" });

    const result = await expireNonQualifyingWebsiteDeal("https://www.senheng.com.my/product/samsung-65-tv");

    expect(result).toBe("no_deal");
    expect(expireDealMock).not.toHaveBeenCalled();
  });
});

describe("createVerifiedWebsiteDealCandidate — ingestion/lookup failure handling (Part 7: ingestion now happens BEFORE the AI call)", () => {
  it("ingestion_failed when persistNormalizedListingObservation rejects the observation — the verifier is never even called", async () => {
    persistNormalizedListingObservationMock.mockResolvedValue({ ok: false, code: "persist_failed", reason: "db unavailable" });
    const verifier = fakeVerifier({ status: "ok", verdict: { verdict: "VERIFIED", confidence: 95, reason: "ok" }, usage: { aiProvider: "deepseek", aiModel: "x", aiOperation: "deal_verifier", promptTokens: 1, completionTokens: 1, totalTokens: 2, latencyMs: 1 } });

    const result = await createVerifiedWebsiteDealCandidate({ ...BASE_INPUT, candidate: makeCandidate(), verifier });

    expect(result).toEqual({ status: "ingestion_failed", code: "persist_failed", reason: "db unavailable" });
    expect(upsertQualifyingDealMock).not.toHaveBeenCalled();
    expect(verifier.verify).not.toHaveBeenCalled();
  });

  it("ingestion_failed surfaces persistNormalizedListingObservation's OWN narrow error (production-diagnosis follow-up, Part 2) when an item-level issue exists", async () => {
    persistNormalizedListingObservationMock.mockResolvedValue({ ok: false, code: "validation_failed", reason: "imageUrl:invalid_url" });
    const verifier = fakeVerifier({ status: "ok", verdict: { verdict: "VERIFIED", confidence: 95, reason: "ok" }, usage: { aiProvider: "deepseek", aiModel: "x", aiOperation: "deal_verifier", promptTokens: 1, completionTokens: 1, totalTokens: 2, latencyMs: 1 } });

    const result = await createVerifiedWebsiteDealCandidate({ ...BASE_INPUT, candidate: makeCandidate(), verifier });

    expect(result).toEqual({ status: "ingestion_failed", code: "validation_failed", reason: "imageUrl:invalid_url" });
  });

  it("ingestion_failed surfaces unknown_marketplace without ever calling the verifier", async () => {
    persistNormalizedListingObservationMock.mockResolvedValue({ ok: false, code: "unknown_marketplace", reason: 'Unknown marketplace slug "senheng"' });
    const verifier = fakeVerifier({ status: "ok", verdict: { verdict: "VERIFIED", confidence: 95, reason: "ok" }, usage: { aiProvider: "deepseek", aiModel: "x", aiOperation: "deal_verifier", promptTokens: 1, completionTokens: 1, totalTokens: 2, latencyMs: 1 } });

    const result = await createVerifiedWebsiteDealCandidate({ ...BASE_INPUT, candidate: makeCandidate(), verifier });

    expect(result).toEqual({ status: "ingestion_failed", code: "unknown_marketplace", reason: 'Unknown marketplace slug "senheng"' });
    expect(verifier.verify).not.toHaveBeenCalled();
  });
});

// -----------------------------------------------------------------------------
// Production-diagnosis follow-up — post-filter visibility gap
// -----------------------------------------------------------------------------
// Real production showed candidatesInspected=3 filteredOut=0 with EVERY
// AI-verifier counter (including aiVerifierSkippedUnchanged) at zero — proof
// that the pipeline was silently dropping filter-passing candidates
// somewhere between passesCheapDealFilter() and DealVerifier.verify(),
// before any counter could ever see them. Root cause: process-watch-
// target.ts had its OWN `if (!candidate.listing) return;` pre-check (now
// removed — this function's identical internal guard is the single source
// of truth) and the switch statement's `default: break` silently swallowed
// no_listing/manual_takeover/ingestion_failed. Both are fixed; these tests
// prove createVerifiedWebsiteDealCandidate's own return status is now the
// complete, observable taxonomy.

describe("Test 10 (production regression) — existing listing with ai_verification={} is immediately eligible", () => {
  it("current=3199/original=4999/ai_verification={} (parsed as null) + same observed facts -> DealVerifier IS called, never treated as already-verified merely because price columns match", async () => {
    // loadListingAiVerificationByIdMock already defaults (beforeEach) to
    // null — exactly what parseAiVerificationState({}) resolves to for a
    // pre-migration listing whose column just received its '{}'::jsonb
    // default.
    const candidate = makeCandidate({
      currentPrice: 3199,
      referencePrice: 4999,
      currentPriceEvidence: "SCHEMA_ORG_PRICE_SPECIFICATION",
      referencePriceEvidence: "SCHEMA_ORG_LIST_PRICE",
    });
    const verifier = fakeVerifier({
      status: "ok",
      verdict: { verdict: "VERIFIED", confidence: 95, reason: "ok" },
      usage: { aiProvider: "deepseek", aiModel: "x", aiOperation: "deal_verifier", promptTokens: 1, completionTokens: 1, totalTokens: 2, latencyMs: 1 },
    });

    const result = await createVerifiedWebsiteDealCandidate({ ...BASE_INPUT, candidate, verifier });

    expect(persistNormalizedListingObservationMock).toHaveBeenCalledTimes(1);
    expect(loadListingAiVerificationByIdMock).toHaveBeenCalledWith("listing-1");
    expect(verifier.verify).toHaveBeenCalledTimes(1);
    expect(result.status).toBe("candidate_upserted");
  });
});

describe("Production-diagnosis follow-up — bounded [deal-verifier] pre-call-exit sample", () => {
  it("logs pre-call-exit for no_listing (before ingestion, before any listing/fingerprint exists)", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const preCallExitBudget = { canSample: () => true, recordSample: vi.fn() };
    const verifier: DealVerifier = { verify: vi.fn() };

    const result = await createVerifiedWebsiteDealCandidate({ ...BASE_INPUT, candidate: makeCandidate({ listing: null }), verifier, preCallExitBudget });

    expect(result).toEqual({ status: "no_listing" });
    expect(logSpy).toHaveBeenCalledWith(
      "[deal-verifier] pre-call-exit",
      expect.objectContaining({ status: "no_listing", listingIdPresent: false, aiVerificationStatePresent: false, fingerprintChanged: null })
    );
    expect(preCallExitBudget.recordSample).toHaveBeenCalledTimes(1);
    expect(verifier.verify).not.toHaveBeenCalled();

    logSpy.mockRestore();
  });

  it("logs [website-ingestion] failed with the narrow stage/code/reason for ingestion_failed", async () => {
    persistNormalizedListingObservationMock.mockResolvedValue({ ok: false, code: "validation_failed", reason: "imageUrl:invalid_url" });
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const preCallExitBudget = { canSample: () => true, recordSample: vi.fn() };

    await createVerifiedWebsiteDealCandidate({ ...BASE_INPUT, candidate: makeCandidate(), verifier: fakeVerifier({ status: "not_configured" }), preCallExitBudget });

    expect(logSpy).toHaveBeenCalledWith(
      "[website-ingestion] failed",
      expect.objectContaining({ title: "Samsung 65\" TV", stage: "validation", code: "validation_failed", reason: "imageUrl:invalid_url" })
    );
    expect(preCallExitBudget.recordSample).toHaveBeenCalledTimes(1);

    logSpy.mockRestore();
  });

  it("logs pre-call-exit for skipped_unchanged with listingIdPresent=true and aiVerificationStatePresent=true", async () => {
    const candidate = makeCandidate();
    const fp = fingerprintFor(candidate, "RETAILER_REFERENCE");

    loadListingAiVerificationByIdMock.mockResolvedValue({ version: 1, fingerprint: fp, verdict: "VERIFIED", confidence: 95, reason: "ok", verifiedAt: T0.toISOString(), nextEligibleAt: null, provider: "deepseek", model: "x" });
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const preCallExitBudget = { canSample: () => true, recordSample: vi.fn() };
    const neverCalled: DealVerifier = { verify: vi.fn() };

    await createVerifiedWebsiteDealCandidate({ ...BASE_INPUT, candidate, verifier: neverCalled, preCallExitBudget, now: new Date(T0.getTime() + 1000) });

    expect(logSpy).toHaveBeenCalledWith(
      "[deal-verifier] pre-call-exit",
      expect.objectContaining({ status: "skipped_unchanged", listingIdPresent: true, aiVerificationStatePresent: true, fingerprintChanged: false })
    );

    logSpy.mockRestore();
  });

  it("never logs when the budget is exhausted, and omitting the budget never throws", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const exhausted = { canSample: () => false, recordSample: vi.fn() };

    await createVerifiedWebsiteDealCandidate({ ...BASE_INPUT, candidate: makeCandidate({ listing: null }), verifier: fakeVerifier({ status: "not_configured" }), preCallExitBudget: exhausted });
    expect(logSpy).not.toHaveBeenCalledWith("[deal-verifier] pre-call-exit", expect.anything());
    expect(exhausted.recordSample).not.toHaveBeenCalled();

    await expect(
      createVerifiedWebsiteDealCandidate({ ...BASE_INPUT, candidate: makeCandidate({ listing: null }), verifier: fakeVerifier({ status: "not_configured" }) })
    ).resolves.toEqual({ status: "no_listing" });

    logSpy.mockRestore();
  });
});

describe("Production-diagnosis follow-up — manual_takeover still counts as a real AI call", () => {
  it("calls the verifier (VERIFIED) but discards the result for a manually-managed deal", async () => {
    findExistingDealMock.mockResolvedValue({ id: "deal-manual", status: "active", startsAt: "2026-01-01T00:00:00.000Z", managementSource: "manual" });
    const verifier = fakeVerifier({
      status: "ok",
      verdict: { verdict: "VERIFIED", confidence: 95, reason: "ok" },
      usage: { aiProvider: "deepseek", aiModel: "x", aiOperation: "deal_verifier", promptTokens: 1, completionTokens: 1, totalTokens: 2, latencyMs: 1 },
    });

    const result = await createVerifiedWebsiteDealCandidate({ ...BASE_INPUT, candidate: makeCandidate(), verifier });

    expect(verifier.verify).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ status: "manual_takeover" });
    expect(saveListingAiVerificationMock).toHaveBeenCalledWith("listing-1", expect.objectContaining({ verdict: "VERIFIED" }));
  });
});

// -----------------------------------------------------------------------------
// Part 13 acceptance test — real extraction through to DealVerifier
// -----------------------------------------------------------------------------
// The MOST important acceptance criterion of the ingestion-visibility
// follow-up: a valid direct-retailer listing (Senheng, 10kg Heat Pump
// Dryer, RM2599, list price RM4999, in stock, a REAL page with a
// root-relative og:image — the exact production shape that used to fail
// validation) must successfully persist its factual product/listing/price
// observation and reach DealVerifier. Real extractProductFromHtml,
// normalizeRetailerCatalogItem, and validateListing all run UNMOCKED here —
// only the DB boundary (persistNormalizedListingObservation/repository/
// website-repository, already mocked above) is faked.
describe("Part 13 — end-to-end acceptance test: real extraction -> real normalize -> real validate -> DealVerifier", () => {
  it("a production-shaped Senheng page (root-relative og:image, schema.org priceSpecification) reaches DealVerifier and creates a candidate", async () => {
    const productUrl = "https://www.senheng.com.my/product/10kg-washer-dryer-hd100-a357s8/";
    const html = `
      <html><head>
        <script type="application/ld+json">
        {
          "@context": "https://schema.org",
          "@type": "Product",
          "name": "10kg Heat Pump Dryer",
          "image": "/wp-content/uploads/2024/dryer.jpg",
          "offers": {
            "@type": "Offer",
            "availability": "https://schema.org/InStock",
            "priceSpecification": [
              { "@type": "UnitPriceSpecification", "price": "2599.00", "priceCurrency": "MYR" },
              { "@type": "UnitPriceSpecification", "price": "4999.00", "priceCurrency": "MYR", "priceType": "https://schema.org/ListPrice" }
            ]
          }
        }
        </script>
      </head><body></body></html>
    `;

    const extraction = extractProductFromHtml(html, productUrl, { hostname: "www.senheng.com.my", externalMerchantId: "senheng" });

    // Proves the imageUrl fix as part of the SAME real extraction this
    // candidate is built from — a relative og:image no longer sinks the
    // whole listing's validation.
    expect(extraction.item.imageUrl).toBe("https://www.senheng.com.my/wp-content/uploads/2024/dryer.jpg");
    expect(extraction.price.currentPrice).toBe(2599);
    expect(extraction.price.referencePrice).toBe(4999);

    const normalized = normalizeRetailerCatalogItem(extraction.item, extraction.price, {
      marketplaceSlug: "senheng",
      merchantName: "Senheng",
    });

    expect(normalized).not.toBeNull();

    const validated = validateListing(normalized!);

    expect(validated.ok).toBe(true);

    const candidate: WatchProductCandidate = {
      externalProductId: extraction.item.externalProductId,
      title: extraction.item.title,
      productUrl: extraction.item.productUrl,
      currentPrice: extraction.price.currentPrice,
      referencePrice: extraction.price.referencePrice,
      currency: extraction.price.currency,
      availability: extraction.item.availability,
      imageUrl: extraction.item.imageUrl,
      brand: extraction.item.brand,
      provenanceWatchUrl: "https://www.senheng.com.my/hot-deals/",
      listing: validated.ok ? validated.value : null,
      currentPriceEvidence: extraction.price.currentPriceEvidence,
      referencePriceEvidence: extraction.price.referencePriceEvidence,
    };

    const verifier = fakeVerifier({
      status: "ok",
      verdict: { verdict: "VERIFIED", confidence: 95, reason: "Genuine, well-supported price drop" },
      usage: { aiProvider: "deepseek", aiModel: "deepseek-v4-flash", aiOperation: "deal_verifier", promptTokens: 10, completionTokens: 5, totalTokens: 15, latencyMs: 100 },
    });

    const result = await createVerifiedWebsiteDealCandidate({
      candidate,
      context: CONTEXT,
      provenanceWatchUrl: "https://www.senheng.com.my/hot-deals/",
      discountPercent: 48,
      savingsAmount: 2400,
      evidenceType: "RETAILER_REFERENCE",
      previousObservedPrice: null,
      retailerDisplayedDiscountPercent: null,
      verifier,
    });

    // The acceptance criterion: factual ingestion succeeded (never
    // ingestion_failed), DealVerifier was actually called, and — VERIFIED
    // at 95 — a candidate was created.
    expect(persistNormalizedListingObservationMock).toHaveBeenCalledTimes(1);
    expect(verifier.verify).toHaveBeenCalledTimes(1);
    expect(result.status).toBe("candidate_upserted");
  });
});

// -----------------------------------------------------------------------------
// Part 18 acceptance test — the exact real production example
// -----------------------------------------------------------------------------
// The task's own literal end-to-end fixture: "17kg Front Load Washer with
// Ecobubble", RM3199/RM4999, in stock, a VALID ABSOLUTE image URL (as
// opposed to Part 13's root-relative one — both must work). Proves the
// full chain survives with zero import_runs involvement: cheap-filter-
// passing facts persist through persistNormalizedListingObservation() (its
// listingId returned directly, no second lookup), ai_verification starts
// at null (the '{}' column default), DealVerifier is called exactly once,
// and a VERIFIED 95 verdict creates exactly one candidate.
describe("Part 18 — end-to-end acceptance test: 17kg Front Load Washer with Ecobubble", () => {
  it("current=3199/reference=4999/in_stock/absolute image URL -> factual persistence succeeds, ai_verification={} initially, DealVerifier called exactly once, VERIFIED 95 creates exactly one candidate", async () => {
    const productUrl = "https://www.senheng.com.my/product/17kg-front-load-washer-ecobubble/";
    const html = `
      <html><head>
        <script type="application/ld+json">
        {
          "@context": "https://schema.org",
          "@type": "Product",
          "name": "17kg Front Load Washer with Ecobubble",
          "image": "https://www.senheng.com.my/wp-content/uploads/2024/washer-ecobubble.jpg",
          "offers": {
            "@type": "Offer",
            "availability": "https://schema.org/InStock",
            "priceSpecification": [
              { "@type": "UnitPriceSpecification", "price": "3199.00", "priceCurrency": "MYR" },
              { "@type": "UnitPriceSpecification", "price": "4999.00", "priceCurrency": "MYR", "priceType": "https://schema.org/ListPrice" }
            ]
          }
        }
        </script>
      </head><body></body></html>
    `;

    const extraction = extractProductFromHtml(html, productUrl, { hostname: "www.senheng.com.my", externalMerchantId: "senheng" });

    expect(extraction.item.imageUrl).toBe("https://www.senheng.com.my/wp-content/uploads/2024/washer-ecobubble.jpg");
    expect(extraction.item.availability).toBe("in_stock");
    expect(extraction.price.currentPrice).toBe(3199);
    expect(extraction.price.referencePrice).toBe(4999);

    const normalized = normalizeRetailerCatalogItem(extraction.item, extraction.price, {
      marketplaceSlug: "senheng",
      merchantName: "Senheng",
    });

    expect(normalized).not.toBeNull();

    const validated = validateListing(normalized!);

    expect(validated.ok).toBe(true);

    const candidate: WatchProductCandidate = {
      externalProductId: extraction.item.externalProductId,
      title: extraction.item.title,
      productUrl: extraction.item.productUrl,
      currentPrice: extraction.price.currentPrice,
      referencePrice: extraction.price.referencePrice,
      currency: extraction.price.currency,
      availability: extraction.item.availability,
      imageUrl: extraction.item.imageUrl,
      brand: extraction.item.brand,
      provenanceWatchUrl: "https://www.senheng.com.my/hot-deals/",
      listing: validated.ok ? validated.value : null,
      currentPriceEvidence: extraction.price.currentPriceEvidence,
      referencePriceEvidence: extraction.price.referencePriceEvidence,
    };

    const verifier = fakeVerifier({
      status: "ok",
      verdict: { verdict: "VERIFIED", confidence: 95, reason: "Genuine, well-supported price drop" },
      usage: { aiProvider: "deepseek", aiModel: "deepseek-v4-flash", aiOperation: "deal_verifier", promptTokens: 10, completionTokens: 5, totalTokens: 15, latencyMs: 100 },
    });

    const result = await createVerifiedWebsiteDealCandidate({
      candidate,
      context: CONTEXT,
      provenanceWatchUrl: "https://www.senheng.com.my/hot-deals/",
      discountPercent: 36.01,
      savingsAmount: 1800,
      evidenceType: "RETAILER_REFERENCE",
      previousObservedPrice: null,
      retailerDisplayedDiscountPercent: null,
      verifier,
    });

    // factualIngestionFailed=0 equivalent: never "ingestion_failed".
    expect(result.status).not.toBe("ingestion_failed");
    // Factual persistence attempted exactly once, listingId obtained
    // directly (no separate URL-based lookup — loadListingAiVerificationByIdMock
    // below is called with the id persistNormalizedListingObservation
    // itself returned).
    expect(persistNormalizedListingObservationMock).toHaveBeenCalledTimes(1);
    expect(persistNormalizedListingObservationMock).toHaveBeenCalledWith(validated.ok ? validated.value : null);
    // ai_verification={} initially -> loadListingAiVerificationByIdMock's
    // beforeEach default (null) was consulted, never short-circuited.
    expect(loadListingAiVerificationByIdMock).toHaveBeenCalledWith("listing-1");
    // aiVerifierCalls=1 equivalent.
    expect(verifier.verify).toHaveBeenCalledTimes(1);
    // dealCandidatesCreated=1 equivalent.
    expect(result.status).toBe("candidate_upserted");
  });
});

// -----------------------------------------------------------------------------
// Part 21 — subrequest-exhaustion hardening: AI reservation before DeepSeek
// -----------------------------------------------------------------------------
// Production hit Cloudflare's "Too many subrequests" limit mid-chain: a real
// DeepSeek call succeeded, then saveListingAiVerification itself failed with
// no capacity left. The fix reserves capacity for the WHOLE chain (verify +
// save + possible deal-write) as ONE atomic unit, checked BEFORE verify() is
// ever called — these tests prove that reservation, not just its effect.
describe("createVerifiedWebsiteDealCandidate — Part 21: expensiveWorkBudget exhaustion defers BEFORE any DeepSeek call", () => {
  it("with zero remaining budget, never calls verify(), never persists ai_verification, and returns 'deferred' — not aiVerifierCalls, not AI_UNAVAILABLE", async () => {
    const verifier = fakeVerifier({ status: "ok", verdict: { verdict: "VERIFIED", confidence: 95, reason: "ok" }, usage: { aiProvider: "deepseek", aiModel: "x", aiOperation: "deal_verifier", promptTokens: 1, completionTokens: 1, totalTokens: 2, latencyMs: 1 } });
    const expensiveWorkBudget = createExpensiveEvaluationBudget(0);

    const result = await createVerifiedWebsiteDealCandidate({ ...BASE_INPUT, candidate: makeCandidate(), verifier, expensiveWorkBudget });

    expect(result).toEqual({ status: "deferred" });
    expect(verifier.verify).not.toHaveBeenCalled();
    expect(saveListingAiVerificationMock).not.toHaveBeenCalled();
    expect(upsertQualifyingDealMock).not.toHaveBeenCalled();
    // Factual persistence still happened — CODE HANDLES FACTS never waits on
    // this budget, only the AI/deal-write chain after it does.
    expect(persistNormalizedListingObservationMock).toHaveBeenCalledTimes(1);
  });

  it("a shared budget exhausted by an EARLIER call defers a LATER eligible candidate in the same tick", async () => {
    const expensiveWorkBudget = createExpensiveEvaluationBudget(1);
    const verifierA = fakeVerifier({ status: "ok", verdict: { verdict: "VERIFIED", confidence: 95, reason: "ok" }, usage: { aiProvider: "deepseek", aiModel: "x", aiOperation: "deal_verifier", promptTokens: 1, completionTokens: 1, totalTokens: 2, latencyMs: 1 } });
    const candidateA = makeCandidate({ externalProductId: "p-a", productUrl: "https://www.senheng.com.my/product/a", listing: { ...LISTING, externalProductId: "p-a", productUrl: "https://www.senheng.com.my/product/a" } });

    const resultA = await createVerifiedWebsiteDealCandidate({ ...BASE_INPUT, candidate: candidateA, verifier: verifierA, expensiveWorkBudget });

    expect(resultA.status).toBe("candidate_upserted");
    expect(verifierA.verify).toHaveBeenCalledTimes(1);
    expect(expensiveWorkBudget.remaining).toBe(0);

    const verifierB: DealVerifier = { verify: vi.fn() };
    const candidateB = makeCandidate({ externalProductId: "p-b", productUrl: "https://www.senheng.com.my/product/b", listing: { ...LISTING, externalProductId: "p-b", productUrl: "https://www.senheng.com.my/product/b" } });

    const resultB = await createVerifiedWebsiteDealCandidate({ ...BASE_INPUT, candidate: candidateB, verifier: verifierB, expensiveWorkBudget });

    expect(resultB).toEqual({ status: "deferred" });
    expect(verifierB.verify).not.toHaveBeenCalled();
    // B's own factual observation still persisted — never lost, just its AI
    // evaluation waits for a later tick.
    expect(persistNormalizedListingObservationMock).toHaveBeenCalledTimes(2);
  });

  it("omitting expensiveWorkBudget entirely preserves prior unlimited behavior (every existing caller/test)", async () => {
    const verifier = fakeVerifier({ status: "ok", verdict: { verdict: "VERIFIED", confidence: 95, reason: "ok" }, usage: { aiProvider: "deepseek", aiModel: "x", aiOperation: "deal_verifier", promptTokens: 1, completionTokens: 1, totalTokens: 2, latencyMs: 1 } });

    const result = await createVerifiedWebsiteDealCandidate({ ...BASE_INPUT, candidate: makeCandidate(), verifier });

    expect(result.status).toBe("candidate_upserted");
    expect(verifier.verify).toHaveBeenCalledTimes(1);
  });
});
