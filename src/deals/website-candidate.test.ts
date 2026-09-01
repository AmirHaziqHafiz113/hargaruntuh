import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  handOffDealWatchCandidatesMock,
  findExistingDealMock,
  upsertQualifyingDealMock,
  expireDealMock,
  findListingIdByProductUrlMock,
  patchDealReasonMock,
  refreshDealFactsMock,
} = vi.hoisted(() => ({
  handOffDealWatchCandidatesMock: vi.fn(),
  findExistingDealMock: vi.fn(),
  upsertQualifyingDealMock: vi.fn(),
  expireDealMock: vi.fn(),
  findListingIdByProductUrlMock: vi.fn(),
  patchDealReasonMock: vi.fn(),
  refreshDealFactsMock: vi.fn(),
}));

vi.mock("@/watcher/handoff", () => ({ handOffDealWatchCandidates: handOffDealWatchCandidatesMock }));
vi.mock("./repository", () => ({
  findExistingDeal: findExistingDealMock,
  upsertQualifyingDeal: upsertQualifyingDealMock,
  expireDeal: expireDealMock,
}));
vi.mock("./website-repository", () => ({
  findListingIdByProductUrl: findListingIdByProductUrlMock,
  patchDealReason: patchDealReasonMock,
  refreshDealFacts: refreshDealFactsMock,
}));

import { createVerifiedWebsiteDealCandidate, expireNonQualifyingWebsiteDeal } from "./website-candidate";
import type { DealVerifier } from "@/ai/deal-verifier/types";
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
  handOffDealWatchCandidatesMock.mockResolvedValue({ runId: "run-1", sourceSlug: "senheng-my", status: "succeeded", received: 1, processed: 1, created: 1, updated: 0, rejected: 0, errorCount: 0, errors: [] });
  findExistingDealMock.mockResolvedValue(null);
  upsertQualifyingDealMock.mockResolvedValue("deal-1");
  findListingIdByProductUrlMock.mockResolvedValue("listing-1");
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
    expect(handOffDealWatchCandidatesMock).not.toHaveBeenCalled();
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

    expect(handOffDealWatchCandidatesMock).toHaveBeenCalledWith({ sourceSlug: "senheng-my" }, [LISTING]);
    expect(findListingIdByProductUrlMock).toHaveBeenCalledWith(LISTING.productUrl);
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

describe("createVerifiedWebsiteDealCandidate — not verified, zero writes (Part 6/14)", () => {
  it("UNCERTAIN never hands off to ingestion", async () => {
    const verifier = fakeVerifier({ status: "ok", verdict: { verdict: "UNCERTAIN", confidence: 40, reason: "insufficient evidence" }, usage: { aiProvider: "deepseek", aiModel: "x", aiOperation: "deal_verifier", promptTokens: 1, completionTokens: 1, totalTokens: 2, latencyMs: 1 } });

    const result = await createVerifiedWebsiteDealCandidate({ ...BASE_INPUT, candidate: makeCandidate(), verifier });

    expect(result).toEqual({ status: "not_verified", verdict: "UNCERTAIN", confidence: 40, reason: "insufficient evidence" });
    expect(handOffDealWatchCandidatesMock).not.toHaveBeenCalled();
    expect(upsertQualifyingDealMock).not.toHaveBeenCalled();
  });

  it("INVALID never hands off to ingestion", async () => {
    const verifier = fakeVerifier({ status: "ok", verdict: { verdict: "INVALID", confidence: 90, reason: "misleading" }, usage: { aiProvider: "deepseek", aiModel: "x", aiOperation: "deal_verifier", promptTokens: 1, completionTokens: 1, totalTokens: 2, latencyMs: 1 } });

    const result = await createVerifiedWebsiteDealCandidate({ ...BASE_INPUT, candidate: makeCandidate(), verifier });

    expect(result.status).toBe("not_verified");
    expect(handOffDealWatchCandidatesMock).not.toHaveBeenCalled();
  });

  it("VERIFIED but below the confidence threshold never hands off", async () => {
    const verifier = fakeVerifier({ status: "ok", verdict: { verdict: "VERIFIED", confidence: 50, reason: "weak evidence" }, usage: { aiProvider: "deepseek", aiModel: "x", aiOperation: "deal_verifier", promptTokens: 1, completionTokens: 1, totalTokens: 2, latencyMs: 1 } });

    const result = await createVerifiedWebsiteDealCandidate({ ...BASE_INPUT, candidate: makeCandidate(), verifier });

    expect(result.status).toBe("not_verified");
    expect(handOffDealWatchCandidatesMock).not.toHaveBeenCalled();
  });
});

describe("createVerifiedWebsiteDealCandidate — AI unavailable degrades gracefully (Part 14)", () => {
  it("not_configured -> ai_unavailable, zero writes", async () => {
    const verifier = fakeVerifier({ status: "not_configured" });

    const result = await createVerifiedWebsiteDealCandidate({ ...BASE_INPUT, candidate: makeCandidate(), verifier });

    expect(result).toEqual({ status: "ai_unavailable", reason: "not_configured" });
    expect(handOffDealWatchCandidatesMock).not.toHaveBeenCalled();
  });

  it("unavailable (timeout/429/etc) -> ai_unavailable, zero writes", async () => {
    const verifier = fakeVerifier({ status: "unavailable", reason: "timeout" });

    const result = await createVerifiedWebsiteDealCandidate({ ...BASE_INPUT, candidate: makeCandidate(), verifier });

    expect(result).toEqual({ status: "ai_unavailable", reason: "timeout" });
    expect(handOffDealWatchCandidatesMock).not.toHaveBeenCalled();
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

describe("createVerifiedWebsiteDealCandidate — ingestion/lookup failure handling", () => {
  it("ingestion_failed when handOffDealWatchCandidates reports zero processed", async () => {
    handOffDealWatchCandidatesMock.mockResolvedValue({ runId: "run-1", sourceSlug: "senheng-my", status: "failed", received: 1, processed: 0, created: 0, updated: 0, rejected: 1, errorCount: 1, errors: [] });
    const verifier = fakeVerifier({ status: "ok", verdict: { verdict: "VERIFIED", confidence: 95, reason: "ok" }, usage: { aiProvider: "deepseek", aiModel: "x", aiOperation: "deal_verifier", promptTokens: 1, completionTokens: 1, totalTokens: 2, latencyMs: 1 } });

    const result = await createVerifiedWebsiteDealCandidate({ ...BASE_INPUT, candidate: makeCandidate(), verifier });

    expect(result).toEqual({ status: "ingestion_failed" });
    expect(upsertQualifyingDealMock).not.toHaveBeenCalled();
  });

  it("listing_lookup_failed when the just-ingested listing cannot be found", async () => {
    findListingIdByProductUrlMock.mockResolvedValue(null);
    const verifier = fakeVerifier({ status: "ok", verdict: { verdict: "VERIFIED", confidence: 95, reason: "ok" }, usage: { aiProvider: "deepseek", aiModel: "x", aiOperation: "deal_verifier", promptTokens: 1, completionTokens: 1, totalTokens: 2, latencyMs: 1 } });

    const result = await createVerifiedWebsiteDealCandidate({ ...BASE_INPUT, candidate: makeCandidate(), verifier });

    expect(result).toEqual({ status: "listing_lookup_failed" });
    expect(upsertQualifyingDealMock).not.toHaveBeenCalled();
  });
});
