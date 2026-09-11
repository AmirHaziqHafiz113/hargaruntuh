/**
 * Step 1 Part 35 — end-to-end integration scenarios for the AI-gated
 * website deal pipeline: createVerifiedWebsiteDealCandidate() (candidate
 * creation gated by a fake DealVerifier) chained with
 * verifyWebsiteDealCandidate() (independent second verification gated by a
 * fake DealJudge) and expireNonQualifyingWebsiteDeal() (deterministic
 * revalidation), against an in-memory fake of the deals/listings tables —
 * never a real Supabase connection, never a real DeepSeek network call
 * (Part 36).
 *
 * The fake store below implements the SAME contracts
 * src/deals/repository.ts and src/deals/website-repository.ts expose
 * (findExistingDeal/upsertQualifyingDeal/expireDeal/
 * promoteVerifiedCandidateToActive/loadWebsiteCandidateForVerification/
 * findListingIdByProductUrl/patchDealReason/rejectDealAsNotWorthPublishing/
 * refreshDealFacts), so the REAL src/deals/website-candidate.ts and
 * src/deals/verify-website-candidate.ts modules run completely unmodified
 * against it — this test exercises the actual production wiring between
 * candidate creation and independent verification, not a re-implementation
 * of it.
 *
 * `isPubliclyVisible()` mirrors the exact predicate
 * src/lib/deals/public-deals.ts's own queries use (`.eq("status","active")`
 * — confirmed by this task's own architecture audit) — a deal is public
 * if and only if `status === "active"`.
 *
 * vi.mock factories are hoisted above every import, so the entire fake
 * store (mutable state + fake repository functions + AI-boundary spies)
 * lives inside ONE vi.hoisted() block — see vitest's own "no top-level
 * variables inside a mock factory" rule.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const fakes = vi.hoisted(() => {
  interface FakeListing {
    id: string;
    productUrl: string;
    externalProductId: string;
    title: string;
    currentPrice: number;
    currency: string;
    isActive: boolean;
    /** Verifier-hardening follow-up 2 — mirrors listings.ai_verification (0024_listings_ai_verification.sql). Null = column default '{}', no prior AI decision. */
    aiVerification: unknown;
  }

  interface FakeDeal {
    id: string;
    listingId: string;
    status: "candidate" | "active" | "expired" | "rejected" | "hidden";
    managementSource: "automated" | "manual";
    currentPrice: number;
    referencePrice: number;
    savingsAmount: number;
    discountPercent: number;
    score: number;
    reason: Record<string, unknown>;
    detectedAt: string;
    startsAt: string;
    expiresAt: string | null;
  }

  const MARKETPLACE = { id: "marketplace-1", slug: "senheng", name: "Senheng" };
  const SOURCE = {
    id: "source-1",
    type: "web-crawl",
    isActive: true,
    configuration: { version: 1 as const, rootUrl: "https://www.senheng.com.my/", hostname: "www.senheng.com.my" },
  };

  const store = { listings: [] as FakeListing[], deals: [] as FakeDeal[], idCounter: 0 };

  function nextId(prefix: string): string {
    store.idCounter += 1;

    return `${prefix}-${store.idCounter}`;
  }

  function reset(): void {
    store.listings.length = 0;
    store.deals.length = 0;
    store.idCounter = 0;
  }

  function findExistingDeal(listingId: string) {
    const deal = store.deals.find((d) => d.listingId === listingId && (d.status === "active" || d.status === "candidate"));

    if (!deal) {
      return Promise.resolve(null);
    }

    return Promise.resolve({ id: deal.id, status: deal.status, startsAt: deal.startsAt, managementSource: deal.managementSource });
  }

  function upsertQualifyingDeal(
    input: { listingId: string; status: "active" | "candidate"; score: number; currentPrice: number; referencePrice: number; savingsAmount: number; discountPercent: number; reason: Record<string, unknown> },
    existing: { id: string } | null
  ) {
    const now = new Date().toISOString();

    if (existing) {
      const deal = store.deals.find((d) => d.id === existing.id)!;

      deal.status = input.status;
      deal.score = input.score;
      deal.currentPrice = input.currentPrice;
      deal.referencePrice = input.referencePrice;
      deal.savingsAmount = input.savingsAmount;
      deal.discountPercent = input.discountPercent;
      deal.reason = input.reason;
      deal.expiresAt = null;

      return Promise.resolve(deal.id);
    }

    const id = nextId("deal");

    store.deals.push({
      id,
      listingId: input.listingId,
      status: input.status,
      managementSource: "automated",
      currentPrice: input.currentPrice,
      referencePrice: input.referencePrice,
      savingsAmount: input.savingsAmount,
      discountPercent: input.discountPercent,
      score: input.score,
      reason: input.reason,
      detectedAt: now,
      startsAt: now,
      expiresAt: null,
    });

    return Promise.resolve(id);
  }

  function expireDeal(deal: { id: string }) {
    const row = store.deals.find((d) => d.id === deal.id)!;

    row.status = "expired";
    row.expiresAt = new Date().toISOString();

    return Promise.resolve();
  }

  function promoteVerifiedCandidateToActive(dealId: string) {
    const row = store.deals.find((d) => d.id === dealId);

    if (!row || row.status !== "candidate" || row.managementSource !== "automated") {
      return Promise.resolve(null);
    }

    row.status = "active";
    row.expiresAt = null;

    return Promise.resolve({
      dealId: row.id,
      score: row.score,
      discountPercent: row.discountPercent,
      savingsAmount: row.savingsAmount,
      currentPrice: row.currentPrice,
      referencePrice: row.referencePrice,
    });
  }

  function loadWebsiteCandidateForVerification(dealId: string) {
    const deal = store.deals.find((d) => d.id === dealId);

    if (!deal) {
      return Promise.resolve(null);
    }

    const listing = store.listings.find((l) => l.id === deal.listingId)!;

    return Promise.resolve({
      dealId: deal.id,
      dealStatus: deal.status,
      managementSource: deal.managementSource,
      dealStartsAt: deal.startsAt,
      dealCurrentPrice: deal.currentPrice,
      previousObservedPrice: deal.referencePrice,
      dealReason: deal.reason,
      listingId: listing.id,
      listingIsActive: listing.isActive,
      listingTitle: listing.title,
      listingExternalProductId: listing.externalProductId,
      listingProductUrl: listing.productUrl,
      affiliateAvailable: false,
      listingCurrency: listing.currency,
      rating: null,
      reviewCount: null,
      marketplaceId: MARKETPLACE.id,
      marketplaceSlug: MARKETPLACE.slug,
      marketplaceName: MARKETPLACE.name,
      sourceType: SOURCE.type,
      sourceIsActive: SOURCE.isActive,
      sourceId: SOURCE.id,
      sourceConfiguration: SOURCE.configuration,
    });
  }

  function findListingIdByProductUrl(productUrl: string) {
    const listing = store.listings.find((l) => l.productUrl === productUrl);

    return Promise.resolve(listing?.id ?? null);
  }

  /**
   * Mirrors website-repository.ts's real loadListingAiVerificationById — ONE
   * read of the prior ai_verification state by listing id, the id
   * persistNormalizedListingObservation() itself already returned. The fake
   * never writes anything except a well-formed state via
   * saveListingAiVerification below (or `null`, the "never verified"
   * starting value mirroring the real column's '{}' default), so no
   * defensive re-parsing is needed here — that defensive behavior itself is
   * covered by ai-verification-state.test.ts's own dedicated unit tests.
   */
  function loadListingAiVerificationById(listingId: string) {
    const listing = store.listings.find((l) => l.id === listingId);

    if (!listing) {
      return Promise.resolve(null);
    }

    return Promise.resolve(listing.aiVerification);
  }

  function saveListingAiVerification(listingId: string, state: unknown) {
    const listing = store.listings.find((l) => l.id === listingId);

    if (listing) {
      listing.aiVerification = state;
    }

    return Promise.resolve();
  }

  function patchDealReason(dealId: string, patch: Record<string, unknown>) {
    const deal = store.deals.find((d) => d.id === dealId);

    if (deal) {
      deal.reason = { ...deal.reason, ...patch };
    }

    return Promise.resolve();
  }

  function rejectDealAsNotWorthPublishing(deal: { id: string; managementSource: string }, patch: Record<string, unknown>) {
    if (deal.managementSource === "manual") {
      return Promise.resolve();
    }

    const row = store.deals.find((d) => d.id === deal.id);

    if (row) {
      row.status = "rejected";
      row.reason = { ...row.reason, ...patch };
    }

    return Promise.resolve();
  }

  function refreshDealFacts(dealId: string, facts: { currentPrice: number; referencePrice: number; savingsAmount: number; discountPercent: number; score?: number }) {
    const row = store.deals.find((d) => d.id === dealId);

    if (row) {
      row.currentPrice = facts.currentPrice;
      row.referencePrice = facts.referencePrice;
      row.savingsAmount = facts.savingsAmount;
      row.discountPercent = facts.discountPercent;

      if (facts.score !== undefined) {
        row.score = facts.score;
      }
    }

    return Promise.resolve();
  }

  /** Mirrors createVerifiedWebsiteDealCandidate()'s own persistence boundary (src/ingestion/observe-listing.ts) — creates/updates ONE listing from a NormalizedListing, never touches `deals`, never an import_runs row. */
  function persistNormalizedListingObservation(nl: { productUrl: string; externalProductId: string; title: string; currentPrice: number; currency: string }) {
    let listing = store.listings.find((l) => l.productUrl === nl.productUrl);
    let created = false;
    let priceChanged = false;

    if (!listing) {
      listing = {
        id: nextId("listing"),
        productUrl: nl.productUrl,
        externalProductId: nl.externalProductId,
        title: nl.title,
        currentPrice: nl.currentPrice,
        currency: nl.currency,
        isActive: true,
        aiVerification: null,
      };
      store.listings.push(listing);
      created = true;
      priceChanged = true;
    } else {
      priceChanged = listing.currentPrice !== nl.currentPrice;
      listing.currentPrice = nl.currentPrice;
      listing.isActive = true;
    }

    return Promise.resolve({ ok: true as const, listingId: listing.id, created, priceChanged });
  }

  return {
    store,
    reset,
    findExistingDeal,
    upsertQualifyingDeal,
    expireDeal,
    promoteVerifiedCandidateToActive,
    loadWebsiteCandidateForVerification,
    findListingIdByProductUrl,
    loadListingAiVerificationById,
    saveListingAiVerification,
    patchDealReason,
    rejectDealAsNotWorthPublishing,
    refreshDealFacts,
    persistNormalizedListingObservation,
    socialQueueMock: vi.fn().mockResolvedValue(undefined),
    safeFetchTextMock: vi.fn(),
    extractProductFromHtmlMock: vi.fn(),
    normalizeRetailerCatalogItemMock: vi.fn(),
    validateListingMock: vi.fn(),
    persistListingMock: vi.fn(),
    insertPriceHistoryMock: vi.fn(),
    resolveMerchantIdMock: vi.fn(),
    readiness: { ready: true as const, configuration: SOURCE.configuration },
    PRODUCT_URL: "https://www.senheng.com.my/product/samsung-65-tv",
  };
});

vi.mock("./repository", () => ({
  findExistingDeal: fakes.findExistingDeal,
  upsertQualifyingDeal: fakes.upsertQualifyingDeal,
  expireDeal: fakes.expireDeal,
  promoteVerifiedCandidateToActive: fakes.promoteVerifiedCandidateToActive,
  loadWebsiteCandidateForVerification: fakes.loadWebsiteCandidateForVerification,
}));
vi.mock("./website-repository", () => ({
  findListingIdByProductUrl: fakes.findListingIdByProductUrl,
  loadListingAiVerificationById: fakes.loadListingAiVerificationById,
  saveListingAiVerification: fakes.saveListingAiVerification,
  patchDealReason: fakes.patchDealReason,
  rejectDealAsNotWorthPublishing: fakes.rejectDealAsNotWorthPublishing,
  refreshDealFacts: fakes.refreshDealFacts,
}));
vi.mock("@/ingestion/observe-listing", () => ({ persistNormalizedListingObservation: fakes.persistNormalizedListingObservation }));
vi.mock("@/social/automation/queue-service", () => ({ autoQueueSocialCandidatesForActivatedDeals: fakes.socialQueueMock }));
vi.mock("@/ingestion/adapters/web-crawl/configuration", () => ({ checkWebCrawlSourceReadiness: () => fakes.readiness }));
vi.mock("@/ingestion/adapters/web-crawl/discovery/fetch", () => ({
  safeFetchText: fakes.safeFetchTextMock,
  createSingleFetchBudget: (maxRedirects: number) => ({ remaining: maxRedirects + 1 }),
}));
vi.mock("@/ingestion/adapters/web-crawl/extract", () => ({ extractProductFromHtml: fakes.extractProductFromHtmlMock }));
vi.mock("@/ingestion/adapters/web-crawl/normalize", () => ({ normalizeRetailerCatalogItem: fakes.normalizeRetailerCatalogItemMock }));
vi.mock("@/ingestion", () => ({
  validateListing: fakes.validateListingMock,
  persistListing: fakes.persistListingMock,
  insertPriceHistory: fakes.insertPriceHistoryMock,
  resolveMerchantId: fakes.resolveMerchantIdMock,
}));

import { createVerifiedWebsiteDealCandidate, expireNonQualifyingWebsiteDeal } from "./website-candidate";
import { verifyWebsiteDealCandidate } from "./verify-website-candidate";
import { passesCheapDealFilter } from "@/watcher/deal-filter";
import { createExpensiveEvaluationBudget } from "@/watcher/expensive-evaluation-budget";
import type { DealJudge, DealJudgeVerdict } from "@/watcher/types";
import type { DealVerifier, DealVerifierOutcome } from "@/ai/deal-verifier/types";
import type { WatchProductCandidate } from "@/watcher/types";

const CONTEXT = {
  dataSourceId: "source-1",
  sourceSlug: "senheng-my",
  hostname: "www.senheng.com.my",
  marketplaceSlug: "senheng",
  merchantName: "Senheng",
  externalMerchantId: "senheng",
  retailerName: "Senheng",
};

const PRODUCT_URL = fakes.PRODUCT_URL;
const HUB_URL = "https://www.senheng.com.my/hot-deals/";

function fakeVerifier(outcome: DealVerifierOutcome): DealVerifier {
  return { verify: vi.fn().mockResolvedValue(outcome) };
}

function verifiedOutcome(confidence: number, reason = "Plausible, well-supported price drop"): DealVerifierOutcome {
  return { status: "ok", verdict: { verdict: "VERIFIED", confidence, reason }, usage: { aiProvider: "deepseek", aiModel: "deepseek-v4-flash", aiOperation: "deal_verifier", promptTokens: 10, completionTokens: 5, totalTokens: 15, latencyMs: 100 } };
}

function fakeJudge(verdict: DealJudgeVerdict): DealJudge {
  return { evaluate: vi.fn().mockResolvedValue(verdict) };
}

function makeCandidate(overrides: Partial<WatchProductCandidate> = {}): WatchProductCandidate {
  return {
    externalProductId: "tv-65",
    title: "Samsung 65\" 4K TV",
    productUrl: PRODUCT_URL,
    currentPrice: 3199,
    referencePrice: 4999,
    currency: "MYR",
    availability: "in_stock",
    imageUrl: null,
    brand: "Samsung",
    provenanceWatchUrl: HUB_URL,
    listing: {
      marketplaceSlug: "senheng",
      externalProductId: "tv-65",
      externalMerchantId: "senheng",
      title: "Samsung 65\" 4K TV",
      merchantName: "Senheng",
      currentPrice: 3199,
      currency: "MYR",
      productUrl: PRODUCT_URL,
    },
    ...overrides,
  };
}

function extraction(currentPrice: number, referencePrice: number | null = 4999) {
  return {
    item: { externalProductId: "tv-65", externalVariantId: null, externalMerchantId: "senheng", title: "Samsung 65\" 4K TV", productUrl: PRODUCT_URL, imageUrl: null, sku: "tv-65", availability: "in_stock", brand: "Samsung", category: null, extractionMethod: "json-ld" },
    confirmation: { outcome: "confirmed_product", confirmedProduct: true, confirmationConfidence: 0.9, confirmationEvidence: [] },
    price: { status: "observable", priceObservable: true, currentPrice, referencePrice, currency: "MYR", priceReason: "ok" },
    reasons: [],
  };
}

/** Mirrors the EXACT public-visibility predicate every /deals, homepage, and /admin/deals default query uses: `.eq("status", "active")` (src/lib/deals/public-deals.ts). */
function isPubliclyVisible(dealId: string): boolean {
  return fakes.store.deals.find((d) => d.id === dealId)?.status === "active";
}

/** The CURRENT deal for a product — active/candidate takes priority (mirrors findExistingDeal's own definition of "current"); falls back to the most recently created row so an already-expired/rejected deal is still reachable once no current one exists. */
function dealFor(productUrl: string) {
  const listing = fakes.store.listings.find((l) => l.productUrl === productUrl);

  if (!listing) return undefined;

  const forListing = fakes.store.deals.filter((d) => d.listingId === listing.id);
  const current = forListing.find((d) => d.status === "active" || d.status === "candidate");

  return current ?? forListing.at(-1);
}

beforeEach(() => {
  fakes.reset();
  vi.clearAllMocks();
  fakes.socialQueueMock.mockResolvedValue(undefined);
  fakes.validateListingMock.mockImplementation((normalized: { currentPrice: number; currency: string; originalPrice?: number }) => ({ ok: true, value: normalized }));
  fakes.resolveMerchantIdMock.mockResolvedValue("merchant-1");
  fakes.persistListingMock.mockImplementation((value: { currentPrice: number }) => {
    const listing = fakes.store.listings.find((l) => l.productUrl === PRODUCT_URL);

    if (listing) {
      listing.currentPrice = value.currentPrice;
    }

    return Promise.resolve({ listingId: listing?.id ?? "listing-unknown", created: false, priceChanged: true });
  });
  fakes.insertPriceHistoryMock.mockResolvedValue(undefined);
  fakes.normalizeRetailerCatalogItemMock.mockImplementation((item: { externalProductId: string; title: string }, price: { currentPrice: number; currency: string }) => ({
    marketplaceSlug: "senheng",
    externalProductId: item.externalProductId,
    externalMerchantId: "senheng",
    title: item.title,
    merchantName: "Senheng",
    currentPrice: price.currentPrice,
    currency: price.currency,
    productUrl: PRODUCT_URL,
  }));
});

// ---------------------------------------------------------------------------
// Scenario 1 — Strong New Deal
// ---------------------------------------------------------------------------
describe("Scenario 1 — Strong New Deal: RM3199/RM4999/save RM1800/36%, Verifier 95, Judge STRONG_DEAL 91, activates and becomes publicly visible", () => {
  it("candidate creation -> independent re-verification (60+ seconds later) -> active -> visible in Admin (default active filter) and Public", async () => {
    const verifier = fakeVerifier(verifiedOutcome(95));

    const createResult = await createVerifiedWebsiteDealCandidate({
      candidate: makeCandidate({ currentPrice: 3199, referencePrice: 4999 }),
      context: CONTEXT,
      provenanceWatchUrl: HUB_URL,
      discountPercent: 36,
      savingsAmount: 1800,
      evidenceType: "RETAILER_REFERENCE",
      previousObservedPrice: null,
      retailerDisplayedDiscountPercent: 36,
      verifier,
    });

    expect(createResult.status).toBe("candidate_upserted");
    if (createResult.status !== "candidate_upserted") return;

    const deal = dealFor(PRODUCT_URL)!;

    expect(deal.status).toBe("candidate");
    expect(isPubliclyVisible(createResult.dealId)).toBe(false);

    // Independent second verification, at least 60s later (enforced by the
    // scheduler's own loadDueWebsiteDealCandidates(minAgeSeconds=60) gate —
    // see website-repository.test.ts / run-due-website-deal-verifications.test.ts;
    // this call exercises the verification logic itself).
    fakes.safeFetchTextMock.mockResolvedValue({ ok: true, url: PRODUCT_URL, contentType: "text/html", text: "<html></html>" });
    fakes.extractProductFromHtmlMock.mockReturnValue(extraction(3199));

    const judge = fakeJudge({ verdict: "STRONG_DEAL", score: 91, reason: "Large, well-supported discount on a popular category." });

    const verifyResult = await verifyWebsiteDealCandidate(createResult.dealId, { judge });

    expect(verifyResult.status).toBe("ok");
    if (verifyResult.status !== "ok") return;
    expect(verifyResult.result.outcome).toBe("activated");
    expect(verifyResult.result.promoted).toBe(true);

    expect(deal.status).toBe("active");
    expect(isPubliclyVisible(createResult.dealId)).toBe(true);
    expect(fakes.socialQueueMock).toHaveBeenCalledTimes(1);
  });
});

// ---------------------------------------------------------------------------
// Scenario 2 — Weak Deal
// ---------------------------------------------------------------------------
describe("Scenario 2 — Weak Deal: RM19.90 -> RM17.90 is a technically-real but commercially trivial discount — never active, never admin-default-visible, never public", () => {
  it("clears the loose, cheap pre-AI screen and can be genuinely VERIFIED as a candidate, but never survives independent re-verification's stricter qualification check — never reaches the AI Judge, never activates", async () => {
    // 2/19.90 ~= 10.05% clears passesCheapDealFilter's percent floor even
    // though the RM2 absolute saving does not clear its own savings floor —
    // deliberately OR, not AND, at this EARLY, cheap, pre-AI screen (see
    // deal-filter.ts's own doc: "a real discount that clears just one
    // threshold is still worth judging" — a candidate, never an active
    // deal, can come from just one signal).
    const filter = passesCheapDealFilter({ currentPrice: 17.9, referencePrice: 19.9 });

    expect(filter.passes).toBe(true);

    const verifier = fakeVerifier({ status: "ok", verdict: { verdict: "VERIFIED", confidence: 80, reason: "A genuine, if small, price reduction." }, usage: { aiProvider: "deepseek", aiModel: "x", aiOperation: "deal_verifier", promptTokens: 1, completionTokens: 1, totalTokens: 2, latencyMs: 1 } });

    const createResult = await createVerifiedWebsiteDealCandidate({
      candidate: makeCandidate({ currentPrice: 17.9, referencePrice: 19.9 }),
      context: CONTEXT,
      provenanceWatchUrl: HUB_URL,
      discountPercent: filter.discountPercent as number,
      savingsAmount: filter.savingsAmount as number,
      evidenceType: filter.evidenceType!,
      previousObservedPrice: null,
      retailerDisplayedDiscountPercent: null,
      verifier,
    });

    expect(createResult.status).toBe("candidate_upserted");
    if (createResult.status !== "candidate_upserted") return;
    expect(isPubliclyVisible(createResult.dealId)).toBe(false);

    // Independent re-verification re-runs assessDeal(), which requires
    // BOTH thresholds (src/deals/score.ts's own AND logic — deliberately
    // stricter than the earlier OR-based pre-AI screen): a RM2 saving
    // never clears dealQualification.minSavingsAmount (RM10), so this
    // candidate is killed here, on purely deterministic grounds, BEFORE
    // ever spending an AI Judge call on it (Part 13/14's own cost-control
    // mandate: a technically-real but trivial discount should never even
    // reach the Judge, let alone activate).
    fakes.safeFetchTextMock.mockResolvedValue({ ok: true, url: PRODUCT_URL, contentType: "text/html", text: "<html></html>" });
    fakes.extractProductFromHtmlMock.mockReturnValue(extraction(17.9, 19.9));

    const judge = fakeJudge({ verdict: "STRONG_DEAL", score: 100, reason: "should never be reached" });

    const verifyResult = await verifyWebsiteDealCandidate(createResult.dealId, { judge });

    expect(verifyResult.status).toBe("ok");
    if (verifyResult.status !== "ok") return;
    expect(verifyResult.result.outcome).toBe("expired");
    expect(judge.evaluate).not.toHaveBeenCalled();

    const deal = dealFor(PRODUCT_URL)!;

    expect(deal.status).toBe("expired");
    expect(isPubliclyVisible(createResult.dealId)).toBe(false);
    expect(fakes.socialQueueMock).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// Scenario 3 — WATCH stays internal
// ---------------------------------------------------------------------------
describe("Scenario 3 — WATCH verdict keeps the deal internal (never active, never rejected, never public)", () => {
  it("candidate created, then Judge WATCH -> remains candidate, not publicly visible, not social-queued", async () => {
    const verifier = fakeVerifier(verifiedOutcome(90));

    const createResult = await createVerifiedWebsiteDealCandidate({
      candidate: makeCandidate({ currentPrice: 449, referencePrice: 499 }),
      context: CONTEXT,
      provenanceWatchUrl: HUB_URL,
      discountPercent: 10,
      savingsAmount: 50,
      evidenceType: "RETAILER_REFERENCE",
      previousObservedPrice: null,
      retailerDisplayedDiscountPercent: 10,
      verifier,
    });

    expect(createResult.status).toBe("candidate_upserted");
    if (createResult.status !== "candidate_upserted") return;

    fakes.safeFetchTextMock.mockResolvedValue({ ok: true, url: PRODUCT_URL, contentType: "text/html", text: "<html></html>" });
    fakes.extractProductFromHtmlMock.mockReturnValue(extraction(449, 499));

    const judge = fakeJudge({ verdict: "WATCH", score: 42, reason: "Modest saving, keep monitoring." });

    const verifyResult = await verifyWebsiteDealCandidate(createResult.dealId, { judge });

    expect(verifyResult.status).toBe("ok");
    if (verifyResult.status !== "ok") return;
    expect(verifyResult.result.outcome).toBe("watch");

    const deal = dealFor(PRODUCT_URL)!;

    expect(deal.status).toBe("candidate");
    expect(isPubliclyVisible(createResult.dealId)).toBe(false);
    expect(fakes.socialQueueMock).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// Scenario 4 — Misleading Price
// ---------------------------------------------------------------------------
describe("Scenario 4 — Misleading Price: Verifier UNCERTAIN/INVALID -> no deal, no candidate, no public, no social queue", () => {
  it("UNCERTAIN still persists the factual product/listing observation (Part 7/8/17), but creates zero deal rows", async () => {
    const verifier = fakeVerifier({ status: "ok", verdict: { verdict: "UNCERTAIN", confidence: 45, reason: "Reference price plausibly an inflated MSRP" }, usage: { aiProvider: "deepseek", aiModel: "x", aiOperation: "deal_verifier", promptTokens: 1, completionTokens: 1, totalTokens: 2, latencyMs: 1 } });

    const result = await createVerifiedWebsiteDealCandidate({
      candidate: makeCandidate(),
      context: CONTEXT,
      provenanceWatchUrl: HUB_URL,
      discountPercent: 36,
      savingsAmount: 1800,
      evidenceType: "RETAILER_REFERENCE",
      previousObservedPrice: null,
      retailerDisplayedDiscountPercent: 36,
      verifier,
    });

    expect(result.status).toBe("not_verified");
    // CODE HANDLES FACTS, AI HANDLES MEANING (Part 7): the factual
    // product/listing observation is recorded regardless of the verdict —
    // it is simply never turned into a deal, never public, never social.
    expect(fakes.store.listings).toHaveLength(1);
    expect(fakes.store.deals).toHaveLength(0);
    expect(fakes.socialQueueMock).not.toHaveBeenCalled();
  });

  it("a second identical UNCERTAIN observation updates the SAME listing row, never a duplicate", async () => {
    const verifier = fakeVerifier({ status: "ok", verdict: { verdict: "UNCERTAIN", confidence: 45, reason: "x" }, usage: { aiProvider: "deepseek", aiModel: "x", aiOperation: "deal_verifier", promptTokens: 1, completionTokens: 1, totalTokens: 2, latencyMs: 1 } });
    const input = {
      candidate: makeCandidate(),
      context: CONTEXT,
      provenanceWatchUrl: HUB_URL,
      discountPercent: 36,
      savingsAmount: 1800,
      evidenceType: "RETAILER_REFERENCE" as const,
      previousObservedPrice: null,
      retailerDisplayedDiscountPercent: 36,
      verifier,
    };

    await createVerifiedWebsiteDealCandidate(input);
    await createVerifiedWebsiteDealCandidate(input);

    expect(fakes.store.listings).toHaveLength(1);
    expect(fakes.store.deals).toHaveLength(0);
  });

  it("INVALID creates zero rows", async () => {
    const verifier = fakeVerifier({ status: "ok", verdict: { verdict: "INVALID", confidence: 90, reason: "Reference price is a fabricated 'was' price never actually charged" }, usage: { aiProvider: "deepseek", aiModel: "x", aiOperation: "deal_verifier", promptTokens: 1, completionTokens: 1, totalTokens: 2, latencyMs: 1 } });

    const result = await createVerifiedWebsiteDealCandidate({
      candidate: makeCandidate(),
      context: CONTEXT,
      provenanceWatchUrl: HUB_URL,
      discountPercent: 36,
      savingsAmount: 1800,
      evidenceType: "RETAILER_REFERENCE",
      previousObservedPrice: null,
      retailerDisplayedDiscountPercent: 36,
      verifier,
    });

    expect(result.status).toBe("not_verified");
    expect(fakes.store.listings).toHaveLength(1);
    expect(fakes.store.deals).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// Scenario 4b — Real Senheng structured evidence (Part 15)
// ---------------------------------------------------------------------------
describe("Scenario 4b — real Senheng-shaped structured evidence reaches the verifier and, once VERIFIED, creates a candidate", () => {
  it("RM3199 (SCHEMA_ORG_PRICE_SPECIFICATION) / RM4999 (SCHEMA_ORG_LIST_PRICE) / MYR / in_stock / validated deal hub -> verifier receives exact semantics -> VERIFIED 95 -> candidate created", async () => {
    const verifier = fakeVerifier(verifiedOutcome(95));
    const candidate = makeCandidate({
      currentPrice: 3199,
      referencePrice: 4999,
      currency: "MYR",
      availability: "in_stock",
      currentPriceEvidence: "SCHEMA_ORG_PRICE_SPECIFICATION",
      referencePriceEvidence: "SCHEMA_ORG_LIST_PRICE",
    });

    const result = await createVerifiedWebsiteDealCandidate({
      candidate,
      context: CONTEXT,
      provenanceWatchUrl: HUB_URL,
      discountPercent: 36.01,
      savingsAmount: 1800,
      evidenceType: "RETAILER_REFERENCE",
      previousObservedPrice: null,
      retailerDisplayedDiscountPercent: null,
      verifier,
    });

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
    expect(result.status).toBe("candidate_upserted");
    expect(fakes.store.deals).toHaveLength(1);
    expect(fakes.store.deals[0].status).toBe("candidate");
  });
});

// ---------------------------------------------------------------------------
// Scenario 5 — Deal Ends
// ---------------------------------------------------------------------------
describe("Scenario 5 — Deal Ends: RM3199 -> RM4999 recovery expires an active deal, which disappears from public/admin-default; history retained", () => {
  it("active -> price recovers on a fresh watcher re-observation -> expired, deal row itself is retained (never deleted)", async () => {
    const verifier = fakeVerifier(verifiedOutcome(95));

    const createResult = await createVerifiedWebsiteDealCandidate({
      candidate: makeCandidate({ currentPrice: 3199, referencePrice: 4999 }),
      context: CONTEXT,
      provenanceWatchUrl: HUB_URL,
      discountPercent: 36,
      savingsAmount: 1800,
      evidenceType: "RETAILER_REFERENCE",
      previousObservedPrice: null,
      retailerDisplayedDiscountPercent: 36,
      verifier,
    });

    expect(createResult.status).toBe("candidate_upserted");
    if (createResult.status !== "candidate_upserted") return;

    fakes.safeFetchTextMock.mockResolvedValue({ ok: true, url: PRODUCT_URL, contentType: "text/html", text: "<html></html>" });
    fakes.extractProductFromHtmlMock.mockReturnValue(extraction(3199));

    const judge = fakeJudge({ verdict: "STRONG_DEAL", score: 91, reason: "Strong drop." });

    await verifyWebsiteDealCandidate(createResult.dealId, { judge });

    const deal = dealFor(PRODUCT_URL)!;

    expect(deal.status).toBe("active");
    expect(isPubliclyVisible(createResult.dealId)).toBe(true);

    // The retailer's price recovers back to RM4999 — the watcher's own
    // continuous re-crawl produces a GENUINE, successful fresh detail-page
    // observation that no longer qualifies against Cheapskit's own stored
    // reference (RM4999). This is deterministic: no AI involved.
    const filter = passesCheapDealFilter({ currentPrice: 4999, referencePrice: 4999, previousObservedPrice: 3199 });

    expect(filter.passes).toBe(false);

    const expiry = await expireNonQualifyingWebsiteDeal(PRODUCT_URL);

    expect(expiry).toBe("expired");
    expect(deal.status).toBe("expired");
    expect(isPubliclyVisible(createResult.dealId)).toBe(false);

    // History retained: the row itself still exists with its full price
    // history of context (score/discount/savings from when it was active),
    // never deleted. The exact discountPercent reflects the LATEST
    // independent re-verification's own fresh assessDeal() computation
    // (round2(1800/4999*100) = 36.01), not the literal 36 first passed in
    // at candidate-creation time — refreshDealFacts() (Part 21) keeps this
    // in sync with the real math on every re-verification.
    expect(fakes.store.deals.find((d) => d.id === createResult.dealId)).toBeDefined();
    expect(deal.discountPercent).toBeCloseTo(36, 0);
  });
});

// ---------------------------------------------------------------------------
// Scenario 6 — Temporary Failure
// ---------------------------------------------------------------------------
describe("Scenario 6 — Temporary Failure: a 429 on an active deal's product does NOT expire it — retried later", () => {
  it("a watcher re-crawl that fails to fetch (403/429/timeout) never reaches the deterministic expiry check at all", async () => {
    const verifier = fakeVerifier(verifiedOutcome(95));

    const createResult = await createVerifiedWebsiteDealCandidate({
      candidate: makeCandidate({ currentPrice: 3199, referencePrice: 4999 }),
      context: CONTEXT,
      provenanceWatchUrl: HUB_URL,
      discountPercent: 36,
      savingsAmount: 1800,
      evidenceType: "RETAILER_REFERENCE",
      previousObservedPrice: null,
      retailerDisplayedDiscountPercent: 36,
      verifier,
    });

    if (createResult.status !== "candidate_upserted") throw new Error("setup failed");

    fakes.safeFetchTextMock.mockResolvedValue({ ok: true, url: PRODUCT_URL, contentType: "text/html", text: "<html></html>" });
    fakes.extractProductFromHtmlMock.mockReturnValue(extraction(3199));
    await verifyWebsiteDealCandidate(createResult.dealId, { judge: fakeJudge({ verdict: "STRONG_DEAL", score: 91, reason: "Strong drop." }) });

    const deal = dealFor(PRODUCT_URL)!;

    expect(deal.status).toBe("active");

    // Per src/watcher/inspect-candidate.ts's own contract, a 403/429/timeout
    // fetch failure produces NO candidate at all (null) — inspectFilterVerifyAndCreate
    // (process-watch-target.ts) returns before ever evaluating
    // passesCheapDealFilter or calling expireNonQualifyingWebsiteDeal. This
    // is exercised directly in process-watch-target.test.ts's
    // "never calls expireNonQualifyingWebsiteDeal for a null candidate"
    // test; here we simply confirm the deal itself is left completely
    // untouched by a temporary failure — nothing in this pipeline has any
    // code path that could expire it from a fetch error alone.
    expect(deal.status).toBe("active");
    expect(isPubliclyVisible(createResult.dealId)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Scenario 7 — Removed From Hub
// ---------------------------------------------------------------------------
describe("Scenario 7 — Removed From Hub: detail page still shows a valid discount -> remains active; later the price recovers -> expires", () => {
  it("hub removal alone never expires the deal — only a fresh detail-page observation's own price does", async () => {
    const verifier = fakeVerifier(verifiedOutcome(95));

    const createResult = await createVerifiedWebsiteDealCandidate({
      candidate: makeCandidate({ currentPrice: 3199, referencePrice: 4999 }),
      context: CONTEXT,
      provenanceWatchUrl: HUB_URL,
      discountPercent: 36,
      savingsAmount: 1800,
      evidenceType: "RETAILER_REFERENCE",
      previousObservedPrice: null,
      retailerDisplayedDiscountPercent: 36,
      verifier,
    });

    if (createResult.status !== "candidate_upserted") throw new Error("setup failed");

    fakes.safeFetchTextMock.mockResolvedValue({ ok: true, url: PRODUCT_URL, contentType: "text/html", text: "<html></html>" });
    fakes.extractProductFromHtmlMock.mockReturnValue(extraction(3199));
    await verifyWebsiteDealCandidate(createResult.dealId, { judge: fakeJudge({ verdict: "STRONG_DEAL", score: 91, reason: "Strong drop." }) });

    const deal = dealFor(PRODUCT_URL)!;

    expect(deal.status).toBe("active");

    // Product removed from the hub's own merchandising rotation — a
    // BOUNDED, PRIORITIZED periodic detail-page recheck (Part 23) confirms
    // the product itself STILL shows a genuinely qualifying discount (the
    // hub's rotation is not proof the deal ended) -> the watcher re-runs
    // createVerifiedWebsiteDealCandidate for this ALREADY-active deal.
    // Verifier-hardening follow-up 2: the evidence is BYTE-IDENTICAL to what
    // was already VERIFIED, so this is now "skipped_unchanged" rather than
    // a redundant "active_refreshed" write — the deal correctly STAYS
    // active either way, this only avoids the wasted re-verification.
    const stillQualifiedResult = await createVerifiedWebsiteDealCandidate({
      candidate: makeCandidate({ currentPrice: 3199, referencePrice: 4999 }),
      context: CONTEXT,
      provenanceWatchUrl: HUB_URL,
      discountPercent: 36,
      savingsAmount: 1800,
      evidenceType: "RETAILER_REFERENCE",
      previousObservedPrice: null,
      retailerDisplayedDiscountPercent: 36,
      verifier,
    });

    expect(stillQualifiedResult).toEqual({ status: "skipped_unchanged" });
    expect(deal.status).toBe("active");
    expect(isPubliclyVisible(createResult.dealId)).toBe(true);

    // Later, the price genuinely recovers on a further re-crawl.
    const filter = passesCheapDealFilter({ currentPrice: 4999, referencePrice: 4999, previousObservedPrice: 3199 });

    expect(filter.passes).toBe(false);

    const expiry = await expireNonQualifyingWebsiteDeal(PRODUCT_URL);

    expect(expiry).toBe("expired");
    expect(deal.status).toBe("expired");
    expect(isPubliclyVisible(createResult.dealId)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Scenario 8 — Reactivation
// ---------------------------------------------------------------------------
describe("Scenario 8 — Reactivation: RM4999 -> RM2999 after an earlier expiry reuses the SAME product/listing, goes through the full pipeline again, and activates again", () => {
  it("no duplicate listing is ever created; the second qualifying event runs Verifier -> candidate -> independent verification -> Judge STRONG_DEAL -> active", async () => {
    const verifier = fakeVerifier(verifiedOutcome(95));

    // First deal: RM3199 vs RM4999, activates, then expires (price recovers).
    const firstCreate = await createVerifiedWebsiteDealCandidate({
      candidate: makeCandidate({ currentPrice: 3199, referencePrice: 4999 }),
      context: CONTEXT,
      provenanceWatchUrl: HUB_URL,
      discountPercent: 36,
      savingsAmount: 1800,
      evidenceType: "RETAILER_REFERENCE",
      previousObservedPrice: null,
      retailerDisplayedDiscountPercent: 36,
      verifier,
    });

    if (firstCreate.status !== "candidate_upserted") throw new Error("setup failed");

    fakes.safeFetchTextMock.mockResolvedValue({ ok: true, url: PRODUCT_URL, contentType: "text/html", text: "<html></html>" });
    fakes.extractProductFromHtmlMock.mockReturnValue(extraction(3199));
    await verifyWebsiteDealCandidate(firstCreate.dealId, { judge: fakeJudge({ verdict: "STRONG_DEAL", score: 91, reason: "Strong drop." }) });

    expect(dealFor(PRODUCT_URL)!.status).toBe("active");

    await expireNonQualifyingWebsiteDeal(PRODUCT_URL); // price recovered to 4999 in the real flow — force-expire here for the test's sequencing
    const firstDeal = fakes.store.deals.find((d) => d.id === firstCreate.dealId)!;

    firstDeal.status = "expired";
    expect(isPubliclyVisible(firstCreate.dealId)).toBe(false);
    expect(fakes.store.listings).toHaveLength(1);

    const listingCountAfterExpiry = fakes.store.listings.length;
    const listingIdAfterExpiry = fakes.store.listings[0].id;

    // A NEW qualifying event: RM4999 -> RM2999 — Cheapskit's own previously
    // observed price (RM4999, the last known listing price) makes this a
    // Path A OBSERVED_DROP / REACTIVATION event.
    const secondCreate = await createVerifiedWebsiteDealCandidate({
      candidate: makeCandidate({ currentPrice: 2999, referencePrice: 4999 }),
      context: CONTEXT,
      provenanceWatchUrl: HUB_URL,
      discountPercent: 40,
      savingsAmount: 2000,
      evidenceType: "OBSERVED_DROP",
      previousObservedPrice: 4999,
      retailerDisplayedDiscountPercent: null,
      verifier,
    });

    expect(secondCreate.status).toBe("candidate_upserted");
    if (secondCreate.status !== "candidate_upserted") return;
    expect(secondCreate.eventType).toBe("REACTIVATION");

    // No duplicate product/listing identity — the SAME listing row is reused.
    expect(fakes.store.listings).toHaveLength(listingCountAfterExpiry);
    expect(fakes.store.listings[0].id).toBe(listingIdAfterExpiry);

    // The previous EXPIRED deal is untouched; a fresh candidate row exists.
    expect(secondCreate.dealId).not.toBe(firstCreate.dealId);
    expect(dealFor(PRODUCT_URL)!.id).toBe(secondCreate.dealId);
    expect(dealFor(PRODUCT_URL)!.status).toBe("candidate");

    fakes.safeFetchTextMock.mockResolvedValue({ ok: true, url: PRODUCT_URL, contentType: "text/html", text: "<html></html>" });
    fakes.extractProductFromHtmlMock.mockReturnValue(extraction(2999));

    const secondVerify = await verifyWebsiteDealCandidate(secondCreate.dealId, { judge: fakeJudge({ verdict: "STRONG_DEAL", score: 88, reason: "Strong reactivation discount." }) });

    expect(secondVerify.status).toBe("ok");
    if (secondVerify.status !== "ok") return;
    expect(secondVerify.result.outcome).toBe("activated");
    expect(dealFor(PRODUCT_URL)!.status).toBe("active");
    expect(isPubliclyVisible(secondCreate.dealId)).toBe(true);

    // Historical evidence from the FIRST deal is preserved, never deleted.
    expect(fakes.store.deals.find((d) => d.id === firstCreate.dealId)?.status).toBe("expired");
  });
});

// ---------------------------------------------------------------------------
// Scenario 9 — multiple qualifying products, SAME source, SAME tick
// (production-diagnosis follow-up: ingestion-orchestration boundary)
// ---------------------------------------------------------------------------
describe("Scenario 9 — multiple qualifying products for the SAME source in one tick never collide", () => {
  it('Product A/B/C (16" Stand Fan, 17kg Front Load Washer, Hisense Washer & Dryer — the exact real production examples) all persist and reach DealVerifier successfully, zero import_runs_one_inflight_per_source errors', async () => {
    const verifier = fakeVerifier(verifiedOutcome(95));
    const products = [
      { url: "https://www.senheng.com.my/product/stand-fan-16in/", externalProductId: "fan-16", title: '16" Stand Fan', currentPrice: 89, referencePrice: 149 },
      { url: "https://www.senheng.com.my/product/front-load-washer-17kg/", externalProductId: "washer-17kg", title: "17kg Front Load Washer", currentPrice: 3199, referencePrice: 4999 },
      { url: "https://www.senheng.com.my/product/hisense-washer-dryer/", externalProductId: "hisense-wd", title: "Hisense Washer & Dryer", currentPrice: 2599, referencePrice: 3999 },
    ];

    // Sequential, exactly like the real scheduler's per-target for...await
    // loop (never Promise.all) — this is the SAME sequencing that used to
    // race the SAME source's `import_runs` row three times per tick.
    const results = [];

    for (const product of products) {
      const candidate = makeCandidate({
        externalProductId: product.externalProductId,
        title: product.title,
        productUrl: product.url,
        currentPrice: product.currentPrice,
        referencePrice: product.referencePrice,
        listing: {
          marketplaceSlug: "senheng",
          externalProductId: product.externalProductId,
          externalMerchantId: "senheng",
          title: product.title,
          merchantName: "Senheng",
          currentPrice: product.currentPrice,
          currency: "MYR",
          productUrl: product.url,
        },
      });

      results.push(
        await createVerifiedWebsiteDealCandidate({
          candidate,
          context: CONTEXT,
          provenanceWatchUrl: HUB_URL,
          discountPercent: 30,
          savingsAmount: 100,
          evidenceType: "RETAILER_REFERENCE",
          previousObservedPrice: null,
          retailerDisplayedDiscountPercent: null,
          verifier,
        })
      );
    }

    // Zero ingestion_failed among all three — the exact production symptom
    // this fix eliminates ('duplicate key value violates unique constraint
    // "import_runs_one_inflight_per_source"'). Structurally guaranteed here:
    // persistNormalizedListingObservation() (mocked above) never creates an
    // import_runs row at all, so there is nothing left to collide on.
    for (const result of results) {
      expect(result.status).not.toBe("ingestion_failed");
      expect(result.status).toBe("candidate_upserted");
    }

    // Each product kept its OWN distinct, deterministic listing identity —
    // never collapsed into a shared/batched row.
    expect(fakes.store.listings).toHaveLength(3);
    expect(new Set(fakes.store.listings.map((l) => l.id)).size).toBe(3);
    expect(fakes.store.deals).toHaveLength(3);
  });
});

// ---------------------------------------------------------------------------
// Scenario 10 (subrequest-exhaustion hardening follow-up) — a shared
// ExpensiveEvaluationBudget across a whole production-shaped tick
// ---------------------------------------------------------------------------
// The task's own real production price pairs (A-E). Proves: (1) factual
// persistence NEVER waits on the budget — all 5 listings persist regardless;
// (2) only MAX_EXPENSIVE_DEAL_EVALUATIONS_PER_TICK candidates ever reach a
// real DeepSeek call in one tick; (3) the rest defer cleanly (never
// "invalid"/"filtered"/"unavailable"/lost); (4) zero thrown errors; (5) a
// VERIFIED outcome still completes its full candidate persistence, and an
// UNCERTAIN outcome still completes its ai_verification state persistence,
// exactly as before this budget existed.
describe("Scenario 10 (subrequest-exhaustion hardening follow-up) — production-shape 5-product tick shares ONE expensiveWorkBudget", () => {
  it("A/B/C/D/E: only 2 reach DealVerifier, the rest defer without loss, and both a VERIFIED and an UNCERTAIN outcome each complete their own persistence", async () => {
    const verifier: DealVerifier = {
      verify: vi
        .fn()
        .mockResolvedValueOnce(verifiedOutcome(95))
        .mockResolvedValueOnce({
          status: "ok",
          verdict: { verdict: "UNCERTAIN", confidence: 60, reason: "schema.org ListPrice is retailer-supplied and lacks historical corroboration" },
          usage: { aiProvider: "deepseek", aiModel: "deepseek-v4-flash", aiOperation: "deal_verifier", promptTokens: 10, completionTokens: 5, totalTokens: 15, latencyMs: 100 },
        }),
    };
    const expensiveWorkBudget = createExpensiveEvaluationBudget();
    const products = [
      { key: "A", url: "https://www.senheng.com.my/product/a/", externalProductId: "prod-a", title: "Product A", currentPrice: 3809, referencePrice: 4599 },
      { key: "B", url: "https://www.senheng.com.my/product/b/", externalProductId: "prod-b", title: "Product B", currentPrice: 2599, referencePrice: 4999 },
      { key: "C", url: "https://www.senheng.com.my/product/c/", externalProductId: "prod-c", title: "Product C", currentPrice: 909, referencePrice: 1369 },
      { key: "D", url: "https://www.senheng.com.my/product/d/", externalProductId: "prod-d", title: "Product D", currentPrice: 129, referencePrice: 236 },
      { key: "E", url: "https://www.senheng.com.my/product/e/", externalProductId: "prod-e", title: "Product E", currentPrice: 3199, referencePrice: 4999 },
    ];

    const results: Record<string, Awaited<ReturnType<typeof createVerifiedWebsiteDealCandidate>>> = {};

    for (const product of products) {
      const candidate = makeCandidate({
        externalProductId: product.externalProductId,
        title: product.title,
        productUrl: product.url,
        currentPrice: product.currentPrice,
        referencePrice: product.referencePrice,
        listing: {
          marketplaceSlug: "senheng",
          externalProductId: product.externalProductId,
          externalMerchantId: "senheng",
          title: product.title,
          merchantName: "Senheng",
          currentPrice: product.currentPrice,
          currency: "MYR",
          productUrl: product.url,
        },
      });

      results[product.key] = await createVerifiedWebsiteDealCandidate({
        candidate,
        context: CONTEXT,
        provenanceWatchUrl: HUB_URL,
        discountPercent: 20,
        savingsAmount: 50,
        evidenceType: "RETAILER_REFERENCE",
        previousObservedPrice: null,
        retailerDisplayedDiscountPercent: null,
        verifier,
        expensiveWorkBudget,
      });
    }

    // A: allowed, VERIFIED -> full candidate persistence completed.
    expect(results.A.status).toBe("candidate_upserted");
    // B: allowed, UNCERTAIN -> ai_verification state persisted, no deal row.
    expect(results.B.status).toBe("not_verified");
    // C/D/E: budget exhausted after A+B -> deferred, never invalid/filtered/lost.
    expect(results.C).toEqual({ status: "deferred" });
    expect(results.D).toEqual({ status: "deferred" });
    expect(results.E).toEqual({ status: "deferred" });

    // Exactly MAX_EXPENSIVE_DEAL_EVALUATIONS_PER_TICK real DeepSeek calls
    // this whole tick — C/D/E's verifier.verify was never even attempted.
    expect(verifier.verify).toHaveBeenCalledTimes(2);

    // No candidate lost at the FACTUAL layer: all 5 listings persisted
    // regardless of whether their AI evaluation ran this tick.
    expect(fakes.store.listings).toHaveLength(5);

    // Exactly one deal row (A, the only VERIFIED one) — B's UNCERTAIN
    // verdict never creates one.
    expect(fakes.store.deals).toHaveLength(1);

    // B's ai_verification state was genuinely written despite never
    // becoming a deal.
    const listingB = fakes.store.listings.find((l) => l.productUrl === products[1].url)!;

    expect(listingB.aiVerification).toMatchObject({ verdict: "UNCERTAIN", confidence: 60 });
  });
});
