import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  persistNormalizedListingObservation,
  loadMarketplaceIds,
  findExistingDeal,
  loadExistingShopeeDealSnapshot,
  upsertManualShopeeDeal,
  expireManualShopeeDeal,
  buildShopeeMarketJudgeMock,
  autoQueueSocialCandidatesForActivatedDeals,
} = vi.hoisted(() => ({
  persistNormalizedListingObservation: vi.fn(),
  loadMarketplaceIds: vi.fn(),
  findExistingDeal: vi.fn(),
  loadExistingShopeeDealSnapshot: vi.fn(),
  upsertManualShopeeDeal: vi.fn(),
  expireManualShopeeDeal: vi.fn(),
  buildShopeeMarketJudgeMock: vi.fn(),
  autoQueueSocialCandidatesForActivatedDeals: vi.fn(),
}));

vi.mock("@/ingestion/observe-listing", () => ({ persistNormalizedListingObservation }));
vi.mock("@/ingestion/repository", () => ({ loadMarketplaceIds }));
vi.mock("./deal-write", () => ({
  findExistingDeal,
  loadExistingShopeeDealSnapshot,
  upsertManualShopeeDeal,
  expireManualShopeeDeal,
}));
vi.mock("@/social/automation/queue-service", () => ({ autoQueueSocialCandidatesForActivatedDeals }));
// analyze.ts's default judge (market-deal-judge.ts) transitively imports the
// existing-data-provider, which imports the real supabaseAdmin singleton —
// this throws at module-evaluation time without an env var these tests
// never set. No test here relies on the real provider actually querying
// data (they inject `fetchMarketObservations` explicitly, or `judge`).
vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: {} }));
// Only the "default judge" describe block below exercises this — every
// other test in this file passes `judge` explicitly, short-circuiting
// analyze.ts's call to buildShopeeMarketJudge entirely.
vi.mock("./market-deal-judge", () => ({ buildShopeeMarketJudge: buildShopeeMarketJudgeMock }));

import { analyzeShopeeAffiliateLink } from "./analyze";
import type { BoundedFetchResult } from "./http";

const SHOPEE_MARKETPLACE_ID = "11111111-1111-1111-1111-111111111111";
const LISTING_ID = "22222222-2222-2222-2222-222222222222";
const DEAL_ID = "33333333-3333-3333-3333-333333333333";

function jsonLdHtml(price: number, referencePrice?: number, title = "Haier 20KG Washer"): string {
  const offer: Record<string, unknown> = { "@type": "Offer", price: String(price), priceCurrency: "MYR" };

  return `<html><head><script type="application/ld+json">${JSON.stringify({
    "@type": "Product",
    name: title,
    image: ["https://cf.shopee.com.my/file/washer.jpg"],
    offers: offer,
  })}</script>${
    referencePrice !== undefined
      ? `<meta property="product:original_price:amount" content="${referencePrice}" />`
      : ""
  }</head></html>`;
}

/** Same as jsonLdHtml but with an explicit InStock availability — jsonLdHtml itself omits `offers.availability` entirely, which extract-product-facts.ts parses as `null`, not "in_stock". Needed for cost-optimization tests whose reuse gate requires a genuine, explicit in-stock signal. */
function inStockJsonLdHtml(price: number, referencePrice?: number, title = "Haier 20KG Washer"): string {
  return `<html><head><script type="application/ld+json">${JSON.stringify({
    "@type": "Product",
    name: title,
    image: ["https://cf.shopee.com.my/file/washer.jpg"],
    offers: { "@type": "Offer", price: String(price), priceCurrency: "MYR", availability: "https://schema.org/InStock" },
  })}</script>${
    referencePrice !== undefined ? `<meta property="product:original_price:amount" content="${referencePrice}" />` : ""
  }</head></html>`;
}

function fetcherFor(finalUrl: string, html: string) {
  return async (): Promise<BoundedFetchResult> => ({ ok: true, finalUrl, status: 200, html, hops: [] });
}

const AFFILIATE_URL = "https://shopee.com.my/Haier-20KG-Washer-i.123.456?aff_sub=abc123&utm_source=affiliate";
const CANONICAL_URL = "https://shopee.com.my/Haier-20KG-Washer-i.123.456";

beforeEach(() => {
  vi.clearAllMocks();
  loadMarketplaceIds.mockResolvedValue(new Map([["shopee", SHOPEE_MARKETPLACE_ID]]));
  findExistingDeal.mockResolvedValue(null);
  loadExistingShopeeDealSnapshot.mockResolvedValue(null);
  persistNormalizedListingObservation.mockResolvedValue({ ok: true, listingId: LISTING_ID, created: true, priceChanged: true });
  upsertManualShopeeDeal.mockResolvedValue({ dealId: DEAL_ID, alreadyExisted: false });
  autoQueueSocialCandidatesForActivatedDeals.mockResolvedValue(undefined);
});

describe("analyzeShopeeAffiliateLink", () => {
  it("A: a strong Shopee deal passes the deterministic filter, gets STRONG_DEAL from the judge, and creates a deal with the affiliate URL preserved", async () => {
    const judge = { evaluate: vi.fn().mockResolvedValue({ verdict: "STRONG_DEAL", score: 85, reason: "Meaningful discount." }) };

    const result = await analyzeShopeeAffiliateLink(AFFILIATE_URL, {
      fetcher: fetcherFor(CANONICAL_URL, jsonLdHtml(100, 150)),
      judge,
    });

    expect(result).toMatchObject({ status: "STRONG_DEAL", dealId: DEAL_ID, listingId: LISTING_ID, score: 85 });

    // The listing write must carry the ORIGINAL affiliate URL, never the canonical one.
    expect(persistNormalizedListingObservation).toHaveBeenCalledWith(
      expect.objectContaining({ affiliateUrl: AFFILIATE_URL, productUrl: CANONICAL_URL, currentPrice: 100, originalPrice: 150 })
    );

    expect(upsertManualShopeeDeal).toHaveBeenCalledWith(
      expect.objectContaining({ listingId: LISTING_ID, currentPrice: 100, referencePrice: 150, evidenceType: "RETAILER_REFERENCE" }),
      null
    );
  });

  it("Daily Social Deal Desk (task section 5): a STRONG_DEAL automatically auto-queues social candidates — no manual Social intake required", async () => {
    const judge = { evaluate: vi.fn().mockResolvedValue({ verdict: "STRONG_DEAL", score: 85, reason: "Meaningful discount." }) };

    await analyzeShopeeAffiliateLink(AFFILIATE_URL, { fetcher: fetcherFor(CANONICAL_URL, jsonLdHtml(100, 150)), judge });

    expect(autoQueueSocialCandidatesForActivatedDeals).toHaveBeenCalledWith([
      expect.objectContaining({ dealId: DEAL_ID, score: 85, currentPrice: 100, referencePrice: 150 }),
    ]);
  });

  it("a failure in the automatic social queueing hook never fails Shopee deal qualification itself", async () => {
    autoQueueSocialCandidatesForActivatedDeals.mockRejectedValue(new Error("social queue boom"));
    const judge = { evaluate: vi.fn().mockResolvedValue({ verdict: "STRONG_DEAL", score: 85, reason: "Meaningful discount." }) };

    const result = await analyzeShopeeAffiliateLink(AFFILIATE_URL, { fetcher: fetcherFor(CANONICAL_URL, jsonLdHtml(100, 150)), judge });

    expect(result.status).toBe("STRONG_DEAL");
  });

  it("does NOT auto-queue social candidates for a WATCH (non-qualifying) verdict", async () => {
    const judge = { evaluate: vi.fn().mockResolvedValue({ verdict: "WATCH", score: 40, reason: "Not strong enough." }) };

    await analyzeShopeeAffiliateLink(AFFILIATE_URL, { fetcher: fetcherFor(CANONICAL_URL, jsonLdHtml(100, 150)), judge });

    expect(autoQueueSocialCandidatesForActivatedDeals).not.toHaveBeenCalled();
  });

  // Category-assignment production fix (revised): Shopee capture has no
  // dedicated category field, so the captured TITLE is classified through
  // the SHARED product-family title classifier (category-resolver.ts) —
  // reused verbatim, never a second Shopee-specific classifier.
  it("D: derives categorySlug from the captured title via the shared title classifier and preserves it through to persistNormalizedListingObservation", async () => {
    const judge = { evaluate: vi.fn().mockResolvedValue({ verdict: "STRONG_DEAL", score: 85, reason: "Meaningful discount." }) };

    await analyzeShopeeAffiliateLink(AFFILIATE_URL, {
      fetcher: fetcherFor(CANONICAL_URL, jsonLdHtml(100, 150, "Razer BlackShark V2 X Gaming Headset")),
      judge,
    });

    expect(persistNormalizedListingObservation).toHaveBeenCalledWith(expect.objectContaining({ categorySlug: "gaming" }));
  });

  it("the default fixture title (a washer) now correctly resolves to appliances — the exact production gap this fix closes", async () => {
    const judge = { evaluate: vi.fn().mockResolvedValue({ verdict: "STRONG_DEAL", score: 85, reason: "Meaningful discount." }) };

    await analyzeShopeeAffiliateLink(AFFILIATE_URL, {
      fetcher: fetcherFor(CANONICAL_URL, jsonLdHtml(100, 150, "Haier 20KG Washer")),
      judge,
    });

    expect(persistNormalizedListingObservation).toHaveBeenCalledWith(expect.objectContaining({ categorySlug: "appliances" }));
  });

  it("never fabricates a category — a title matching no known product family leaves categorySlug undefined (persisted as null, never guessed)", async () => {
    const judge = { evaluate: vi.fn().mockResolvedValue({ verdict: "STRONG_DEAL", score: 85, reason: "Meaningful discount." }) };

    await analyzeShopeeAffiliateLink(AFFILIATE_URL, {
      fetcher: fetcherFor(CANONICAL_URL, jsonLdHtml(100, 150, "Special Offer Bundle Pack")),
      judge,
    });

    const call = persistNormalizedListingObservation.mock.calls.at(-1)?.[0];

    expect(call.categorySlug).toBeUndefined();
  });

  it("opaanlp path shape: resolves identity and preserves the affiliate URL byte-for-byte end-to-end", async () => {
    const productionAffiliateUrl =
      "https://s.shopee.com.my/an.abcXYZ?smtt=0.0.0&utm_source=affiliate&aff_sub=CampaignX&aff_sub2=Bot";
    const resolvedProductUrl = "https://shopee.com.my/opaanlp/1782513713/42534045317?smtt=0.0.0";
    const judge = { evaluate: vi.fn().mockResolvedValue({ verdict: "STRONG_DEAL", score: 88, reason: "Strong discount." }) };

    const result = await analyzeShopeeAffiliateLink(productionAffiliateUrl, {
      fetcher: fetcherFor(resolvedProductUrl, jsonLdHtml(100, 150)),
      judge,
    });

    expect(result.status).toBe("STRONG_DEAL");

    if (result.status !== "STRONG_DEAL") {
      throw new Error("expected STRONG_DEAL");
    }

    expect(result.facts.itemId).toBe("42534045317");
    expect(result.facts.shopId).toBe("1782513713");
    // Affiliate URL preserved byte-for-byte — never rewritten to the resolved/canonical URL.
    expect(result.facts.affiliateUrl).toBe(productionAffiliateUrl);
    expect(result.facts.canonicalUrl).toBe(resolvedProductUrl);

    expect(persistNormalizedListingObservation).toHaveBeenCalledWith(
      expect.objectContaining({ affiliateUrl: productionAffiliateUrl, productUrl: resolvedProductUrl })
    );
  });

  it("G: resolves identity from a query-param-style Shopee URL and preserves the affiliate URL byte-for-byte", async () => {
    const messyAffiliateUrl =
      "https://s.shopee.com.my/redirect?aff_id=99&aff_sub1=CampaignX&aff_sub2=Bot&sub=abc%20123&somethingElse=Value";
    const resolvedProductUrl = "https://shopee.com.my/product?shopid=12345&itemid=987654321";
    const judge = { evaluate: vi.fn().mockResolvedValue({ verdict: "STRONG_DEAL", score: 80, reason: "Strong discount." }) };

    const result = await analyzeShopeeAffiliateLink(messyAffiliateUrl, {
      fetcher: fetcherFor(resolvedProductUrl, jsonLdHtml(100, 150)),
      judge,
    });

    expect(result.status).toBe("STRONG_DEAL");

    if (result.status !== "STRONG_DEAL") {
      throw new Error("expected STRONG_DEAL");
    }

    expect(result.facts.affiliateUrl).toBe(messyAffiliateUrl);
    expect(result.facts.canonicalUrl).toBe(resolvedProductUrl);
    expect(result.facts.itemId).toBe("987654321");
    expect(result.facts.shopId).toBe("12345");

    expect(persistNormalizedListingObservation).toHaveBeenCalledWith(
      expect.objectContaining({ affiliateUrl: messyAffiliateUrl, productUrl: resolvedProductUrl })
    );
  });

  it("B: a weak discount (RM100 vs RM105) is filtered out BEFORE any AI call", async () => {
    const judge = { evaluate: vi.fn() };

    const result = await analyzeShopeeAffiliateLink(AFFILIATE_URL, {
      fetcher: fetcherFor(CANONICAL_URL, jsonLdHtml(100, 105)),
      judge,
    });

    expect(result).toMatchObject({ status: "NOT_A_DEAL", reason: "BELOW_THRESHOLD" });
    expect(judge.evaluate).not.toHaveBeenCalled();
    expect(persistNormalizedListingObservation).not.toHaveBeenCalled();
  });

  it("C: analysing the same Shopee product twice with unchanged prices reports ALREADY_EXISTS, no second AI call, no duplicate write", async () => {
    loadExistingShopeeDealSnapshot.mockResolvedValue({
      listingId: LISTING_ID,
      dealId: DEAL_ID,
      dealStatus: "active",
      managementSource: "manual",
      currentPrice: 100,
      referencePrice: 150,
    });
    const judge = { evaluate: vi.fn() };

    const result = await analyzeShopeeAffiliateLink(AFFILIATE_URL, {
      fetcher: fetcherFor(CANONICAL_URL, jsonLdHtml(100, 150)),
      judge,
    });

    expect(result).toMatchObject({ status: "ALREADY_EXISTS", dealId: DEAL_ID, listingId: LISTING_ID });
    expect(judge.evaluate).not.toHaveBeenCalled();
    expect(persistNormalizedListingObservation).not.toHaveBeenCalled();
  });

  it("D: a different affiliate link for the same canonical product preserves the LATEST affiliate URL", async () => {
    const newAffiliateUrl = "https://shopee.com.my/Haier-20KG-Washer-i.123.456?aff_sub=newcampaign";
    const judge = { evaluate: vi.fn().mockResolvedValue({ verdict: "STRONG_DEAL", score: 90, reason: "Still a strong deal." }) };

    // A different affiliate link, but prices moved too so it is not a no-op re-analysis.
    const result = await analyzeShopeeAffiliateLink(newAffiliateUrl, {
      fetcher: fetcherFor(CANONICAL_URL, jsonLdHtml(90, 150)),
      judge,
    });

    expect(result.status).toBe("STRONG_DEAL");
    expect(persistNormalizedListingObservation).toHaveBeenCalledWith(
      expect.objectContaining({ affiliateUrl: newAffiliateUrl, externalProductId: "456", externalMerchantId: "123" })
    );
  });

  it("E: a non-Shopee URL is rejected before any product-fact extraction", async () => {
    const judge = { evaluate: vi.fn() };

    const result = await analyzeShopeeAffiliateLink("https://example.com/not-shopee", {
      fetcher: fetcherFor("https://example.com/not-shopee", "<html></html>"),
      judge,
    });

    expect(result).toEqual({ status: "NOT_SHOPEE", reason: expect.any(String) });
    expect(judge.evaluate).not.toHaveBeenCalled();
  });

  it("F: a blocked/unreadable Shopee page returns NEEDS_PRODUCT_DATA with no AI call and no fake deal", async () => {
    const judge = { evaluate: vi.fn() };

    const result = await analyzeShopeeAffiliateLink(AFFILIATE_URL, {
      fetcher: fetcherFor(CANONICAL_URL, "<html><body><div id=\"root\"></div></body></html>"),
      judge,
    });

    expect(result.status).toBe("NEEDS_PRODUCT_DATA");
    expect(judge.evaluate).not.toHaveBeenCalled();
    expect(persistNormalizedListingObservation).not.toHaveBeenCalled();
  });

  // A/B/C: the exact production case — https://s.shopee.com.my/9zxWtA5oTZ
  // resolves to a REAL Shopee category page carrying only affiliate
  // attribution query state (mmp_pid/uls_trackid/utm_*) and a category
  // number (11000168) — none of which are ever a product item/shop id.
  it("A/B/C: a real Shopee page with only affiliate-attribution/category query state returns BROWSER_RESOLUTION_REQUIRED, never guessing mmp_pid/utm_*/the category number as an id — no persistence, no AI", async () => {
    const judge = { evaluate: vi.fn() };
    const productionAffiliateUrl = "https://s.shopee.com.my/9zxWtA5oTZ";
    const resolvedCategoryUrl =
      "https://shopee.com.my/Health-Beauty-cat.11000168?mmp_pid=affiliate_int_1-13022017&uls_trackid=5clf00v900cj&utm_campaign=id_lh8ipa42tw&utm_content=affiliate_int_1-13022017&utm_medium=affiliates&utm_source=an_18332983801&utm_term=9zxWtA5oTZ";

    const result = await analyzeShopeeAffiliateLink(productionAffiliateUrl, {
      fetcher: fetcherFor(resolvedCategoryUrl, "<html></html>"),
      judge,
    });

    expect(result).toMatchObject({ status: "BROWSER_RESOLUTION_REQUIRED" });
    expect(judge.evaluate).not.toHaveBeenCalled();
    expect(persistNormalizedListingObservation).not.toHaveBeenCalled();
    expect(upsertManualShopeeDeal).not.toHaveBeenCalled();

    if (result.status === "BROWSER_RESOLUTION_REQUIRED") {
      expect(result.diagnostic?.resolvedPathPattern).toBe("/Health-Beauty-cat.11000168");
      // The diagnostic is host/path/query-KEY-name only — never a value,
      // never the tracking ids themselves.
      expect(JSON.stringify(result.diagnostic)).not.toContain("5clf00v900cj");
    }
  });

  it("reports IGNORE without writing a deal when the judge says IGNORE", async () => {
    const judge = { evaluate: vi.fn().mockResolvedValue({ verdict: "IGNORE", score: 20, reason: "Trivial saving." }) };

    const result = await analyzeShopeeAffiliateLink(AFFILIATE_URL, {
      fetcher: fetcherFor(CANONICAL_URL, jsonLdHtml(100, 150)),
      judge,
    });

    expect(result.status).toBe("IGNORE");
    expect(upsertManualShopeeDeal).not.toHaveBeenCalled();
  });

  it("reports AI_UNAVAILABLE without writing a deal when the judge cannot run", async () => {
    const judge = {
      evaluate: vi.fn().mockResolvedValue({ verdict: "WATCH", score: 0, reason: "AI Deal Judge unavailable — retained for later re-judging." }),
    };

    const result = await analyzeShopeeAffiliateLink(AFFILIATE_URL, {
      fetcher: fetcherFor(CANONICAL_URL, jsonLdHtml(100, 150)),
      judge,
    });

    expect(result.status).toBe("AI_UNAVAILABLE");
    expect(upsertManualShopeeDeal).not.toHaveBeenCalled();
  });

  it("rejects an out-of-stock product before any AI call", async () => {
    const judge = { evaluate: vi.fn() };
    const html = `<html><head><script type="application/ld+json">${JSON.stringify({
      "@type": "Product",
      name: "Out Of Stock Item",
      offers: { "@type": "Offer", price: "100", priceCurrency: "MYR", availability: "https://schema.org/OutOfStock" },
    })}</script><meta property="product:original_price:amount" content="150" /></head></html>`;

    const result = await analyzeShopeeAffiliateLink(AFFILIATE_URL, { fetcher: fetcherFor(CANONICAL_URL, html), judge });

    expect(result).toMatchObject({ status: "NOT_A_DEAL", reason: "UNAVAILABLE" });
    expect(judge.evaluate).not.toHaveBeenCalled();
  });

  it("J: reanalysing a listing whose price rose back above threshold expires the previously-active manual deal (NOT_A_DEAL branch)", async () => {
    loadExistingShopeeDealSnapshot.mockResolvedValue({
      listingId: LISTING_ID,
      dealId: DEAL_ID,
      dealStatus: "active",
      managementSource: "manual",
      currentPrice: 100,
      referencePrice: 150,
    });
    const judge = { evaluate: vi.fn() };

    // Price no longer clears the deterministic threshold (RM100 vs RM105) —
    // NOT_A_DEAL, returned before any listing is (re)persisted.
    const result = await analyzeShopeeAffiliateLink(AFFILIATE_URL, {
      fetcher: fetcherFor(CANONICAL_URL, jsonLdHtml(100, 105)),
      judge,
    });

    expect(result).toMatchObject({ status: "NOT_A_DEAL" });
    expect(expireManualShopeeDeal).toHaveBeenCalledWith(DEAL_ID);
  });

  it("J: reanalysing a listing that now has no credible market evidence expires the previously-active manual deal (MARKET_BENCHMARK_UNAVAILABLE branch)", async () => {
    loadExistingShopeeDealSnapshot.mockResolvedValue({
      listingId: LISTING_ID,
      dealId: DEAL_ID,
      dealStatus: "active",
      managementSource: "manual",
      currentPrice: 296.98,
      referencePrice: 250,
    });
    const judge = { evaluate: vi.fn() };
    const fetchMarketObservations = vi.fn(async () => ({ observations: [] }));

    const result = await analyzeShopeeAffiliateLink(AFFILIATE_URL, {
      fetcher: fetcherFor(CANONICAL_URL, jsonLdHtml(296.98, undefined, "REAIM Air Compressor Engin 30L 1500W")),
      judge,
      fetchMarketObservations,
    });

    expect(result.status).toBe("MARKET_BENCHMARK_UNAVAILABLE");
    expect(expireManualShopeeDeal).toHaveBeenCalledWith(DEAL_ID);
  });

  it("J: reanalysing a listing that now scores below the judge's activation threshold (WATCH) expires the previously-active manual deal", async () => {
    findExistingDeal.mockResolvedValue({ id: DEAL_ID, status: "active", startsAt: "2026-01-01T00:00:00.000Z", managementSource: "manual" });
    const judge = { evaluate: vi.fn().mockResolvedValue({ verdict: "WATCH", score: 40, reason: "Below the activation threshold." }) };

    const result = await analyzeShopeeAffiliateLink(AFFILIATE_URL, {
      fetcher: fetcherFor(CANONICAL_URL, jsonLdHtml(100, 150)),
      judge,
    });

    expect(result.status).toBe("WATCH");
    expect(expireManualShopeeDeal).toHaveBeenCalledWith(DEAL_ID);
  });

  it("J: reanalysing a listing the judge now says to IGNORE expires the previously-active manual deal", async () => {
    findExistingDeal.mockResolvedValue({ id: DEAL_ID, status: "active", startsAt: "2026-01-01T00:00:00.000Z", managementSource: "manual" });
    const judge = { evaluate: vi.fn().mockResolvedValue({ verdict: "IGNORE", score: 20, reason: "Trivial saving." }) };

    const result = await analyzeShopeeAffiliateLink(AFFILIATE_URL, {
      fetcher: fetcherFor(CANONICAL_URL, jsonLdHtml(100, 150)),
      judge,
    });

    expect(result.status).toBe("IGNORE");
    expect(expireManualShopeeDeal).toHaveBeenCalledWith(DEAL_ID);
  });

  it("a first-time analysis that does not qualify never attempts to expire a deal (nothing to expire)", async () => {
    // Default beforeEach state: loadExistingShopeeDealSnapshot resolves null.
    const judge = { evaluate: vi.fn() };

    const result = await analyzeShopeeAffiliateLink(AFFILIATE_URL, {
      fetcher: fetcherFor(CANONICAL_URL, jsonLdHtml(100, 105)),
      judge,
    });

    expect(result).toMatchObject({ status: "NOT_A_DEAL" });
    expect(expireManualShopeeDeal).not.toHaveBeenCalled();
  });

  it("does not expire an existing AUTOMATED deal on a non-qualifying reanalysis (only manual rows are this flow's to touch)", async () => {
    findExistingDeal.mockResolvedValue({ id: DEAL_ID, status: "active", startsAt: "2026-01-01T00:00:00.000Z", managementSource: "automated" });
    const judge = { evaluate: vi.fn().mockResolvedValue({ verdict: "IGNORE", score: 20, reason: "Trivial saving." }) };

    const result = await analyzeShopeeAffiliateLink(AFFILIATE_URL, {
      fetcher: fetcherFor(CANONICAL_URL, jsonLdHtml(100, 150)),
      judge,
    });

    expect(result.status).toBe("IGNORE");
    expect(expireManualShopeeDeal).not.toHaveBeenCalled();
  });

  it("preserves the parsed brand on the persisted listing so the canonical product keeps its brand", async () => {
    const judge = { evaluate: vi.fn().mockResolvedValue({ verdict: "STRONG_DEAL", score: 85, reason: "Meaningful discount." }) };

    await analyzeShopeeAffiliateLink(AFFILIATE_URL, {
      fetcher: fetcherFor(CANONICAL_URL, jsonLdHtml(100, 150, "Haier 20KG Washer HW20-B12")),
      judge,
    });

    expect(persistNormalizedListingObservation).toHaveBeenCalledWith(expect.objectContaining({ brand: "haier" }));
  });

  describe("cost-optimization: cross-batch recent-analysis reuse (task Part B section 9, test K)", () => {
    it("K: same identity, same price, still in stock, fresh (<24h) market benchmark, existing STRONG_DEAL judge cache -> reused, no market qualification, no judge call", async () => {
      const fetchMarketObservations = vi.fn(async () => ({ observations: [] }));
      const judge = { evaluate: vi.fn() };

      loadExistingShopeeDealSnapshot.mockResolvedValue({
        listingId: LISTING_ID,
        dealId: DEAL_ID,
        dealStatus: "active",
        managementSource: "manual",
        currentPrice: 100,
        referencePrice: 150,
        discountPercent: 33.33,
        savingsAmount: 50,
        reason: {
          marketBenchmarkVerifiedAt: new Date(Date.now() - 60 * 60 * 1000).toISOString(), // 1h ago
          aiJudge: { verdict: "STRONG_DEAL", score: 88, reason: "Well below typical Malaysia price.", inputFingerprint: "irrelevant-for-this-shortcut", judgeVersion: "v1" },
        },
      });

      const result = await analyzeShopeeAffiliateLink(AFFILIATE_URL, {
        fetcher: fetcherFor(CANONICAL_URL, inStockJsonLdHtml(100, 150)),
        judge,
        fetchMarketObservations,
      });

      expect(result).toMatchObject({ status: "ALREADY_EXISTS", dealId: DEAL_ID, listingId: LISTING_ID, score: 88, recentAnalysisReused: true });
      expect(fetchMarketObservations).not.toHaveBeenCalled();
      expect(judge.evaluate).not.toHaveBeenCalled();
      expect(persistNormalizedListingObservation).not.toHaveBeenCalled();
      expect(upsertManualShopeeDeal).not.toHaveBeenCalled();
    });

    it("does not reuse when the market benchmark has gone stale (>=24h) — market qualification AND the judge both run normally even though the Shopee price is unchanged", async () => {
      // A fresh, newly-found market benchmark (median 140) that DIFFERS from
      // the stored snapshot's referencePrice (150, Shopee's own reference) —
      // this both proves qualification genuinely re-ran (not just reused
      // stale numbers) and avoids the SEPARATE, pre-existing "identical
      // price+reference" ALREADY_EXISTS short-circuit further down the
      // pipeline, which would otherwise mask whether the judge itself ran.
      const fetchMarketObservations = vi.fn(async () => ({
        observations: [retailObservation(140, "Retailer A"), retailObservation(140, "Retailer B"), retailObservation(140, "Retailer C")],
      }));
      const judge = { evaluate: vi.fn().mockResolvedValue({ verdict: "STRONG_DEAL", score: 90, reason: "Still qualifies after refresh." }) };

      loadExistingShopeeDealSnapshot.mockResolvedValue({
        listingId: LISTING_ID,
        dealId: DEAL_ID,
        dealStatus: "active",
        managementSource: "manual",
        currentPrice: 100,
        referencePrice: 150,
        discountPercent: 33.33,
        savingsAmount: 50,
        reason: {
          marketBenchmarkVerifiedAt: new Date(Date.now() - 30 * 60 * 60 * 1000).toISOString(), // 30h ago — stale
          aiJudge: { verdict: "STRONG_DEAL", score: 88, reason: "Old verdict.", inputFingerprint: "old-fingerprint", judgeVersion: "v1" },
        },
      });

      const result = await analyzeShopeeAffiliateLink(AFFILIATE_URL, {
        fetcher: fetcherFor(CANONICAL_URL, inStockJsonLdHtml(100, 150)),
        judge,
        fetchMarketObservations,
      });

      expect(fetchMarketObservations).toHaveBeenCalled();
      expect(judge.evaluate).toHaveBeenCalled();
      expect(result.status).toBe("STRONG_DEAL");
    });

    it("does not reuse when the price has changed since the last analysis", async () => {
      const fetchMarketObservations = vi.fn(async () => ({ observations: [] }));
      const judge = { evaluate: vi.fn().mockResolvedValue({ verdict: "STRONG_DEAL", score: 90, reason: "New price, re-judged." }) };

      loadExistingShopeeDealSnapshot.mockResolvedValue({
        listingId: LISTING_ID,
        dealId: DEAL_ID,
        dealStatus: "active",
        managementSource: "manual",
        currentPrice: 120,
        referencePrice: 150,
        discountPercent: 20,
        savingsAmount: 30,
        reason: {
          marketBenchmarkVerifiedAt: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
          aiJudge: { verdict: "STRONG_DEAL", score: 70, reason: "Old verdict.", inputFingerprint: "old-fingerprint", judgeVersion: "v1" },
        },
      });

      const result = await analyzeShopeeAffiliateLink(AFFILIATE_URL, {
        fetcher: fetcherFor(CANONICAL_URL, inStockJsonLdHtml(100, 150)), // fresh price 100, not the stored 120
        judge,
        fetchMarketObservations,
      });

      expect(fetchMarketObservations).toHaveBeenCalled();
      expect(judge.evaluate).toHaveBeenCalled();
      expect(result.status).toBe("STRONG_DEAL");
    });
  });
});

function retailObservation(price: number, merchantName = "Retailer") {
  return {
    merchantName,
    productTitle: null,
    url: `https://retailer.my/${merchantName.toLowerCase().replace(/\s+/g, "-")}`,
    price,
    availability: "in_stock" as const,
    sourceType: "MARKETPLACE" as const,
    observedAt: "2026-01-01T00:00:00.000Z",
    identityConfidence: "HIGH" as const,
  };
}

describe("analyzeShopeeAffiliateLink — default judge is Malaysia-market-aware", () => {
  it("uses buildShopeeMarketJudge as the default when options.judge is omitted, and threads a real marketBenchmark through to both the persisted deal and the returned result", async () => {
    const marketAwareEvaluate = vi.fn().mockResolvedValue({ verdict: "STRONG_DEAL", score: 91, reason: "Well below the typical Malaysian price." });

    buildShopeeMarketJudgeMock.mockReturnValue({ evaluate: marketAwareEvaluate });

    const fetchMarketObservations = vi.fn(async () => ({
      observations: [retailObservation(289, "Retailer A"), retailObservation(299, "Retailer B"), retailObservation(309, "Retailer C")],
    }));

    // No Shopee reference price at all here (task: "Shopee seller Original
    // Price is OPTIONAL information only") — the market benchmark alone
    // must still qualify and drive the primary discount.
    const result = await analyzeShopeeAffiliateLink(AFFILIATE_URL, {
      fetcher: fetcherFor(CANONICAL_URL, jsonLdHtml(100)),
      fetchMarketObservations,
    });

    expect(buildShopeeMarketJudgeMock).toHaveBeenCalledWith(
      "Haier 20KG Washer",
      expect.objectContaining({ price: 100, sellerOriginalPrice: null }),
      expect.objectContaining({ evidenceType: "MALAYSIA_RETAIL_BENCHMARK", referencePrice: 299 })
    );
    expect(marketAwareEvaluate).toHaveBeenCalledTimes(1);

    const expectedMarketBenchmark = {
      officialRrp: null,
      officialRrpUrl: null,
      medianRetailPrice: 299,
      lowestRetailPrice: 289,
      retailerCount: 3,
      confidence: "HIGH",
      observations: [
        { merchantName: "Retailer A", price: 289, url: "https://retailer.my/retailer-a", observedAt: "2026-01-01T00:00:00.000Z", identityConfidence: "HIGH" },
        { merchantName: "Retailer B", price: 299, url: "https://retailer.my/retailer-b", observedAt: "2026-01-01T00:00:00.000Z", identityConfidence: "HIGH" },
        { merchantName: "Retailer C", price: 309, url: "https://retailer.my/retailer-c", observedAt: "2026-01-01T00:00:00.000Z", identityConfidence: "HIGH" },
      ],
    };

    expect(result).toMatchObject({ status: "STRONG_DEAL", evidenceType: "MALAYSIA_RETAIL_BENCHMARK", marketBenchmark: expectedMarketBenchmark });
    expect(upsertManualShopeeDeal).toHaveBeenCalledWith(expect.objectContaining({ marketBenchmark: expectedMarketBenchmark }), null);
  });

  it("falls back to Shopee's own referencePrice (RETAILER_REFERENCE) and omits marketBenchmark when no retail benchmark could be computed at all", async () => {
    buildShopeeMarketJudgeMock.mockReturnValue({ evaluate: vi.fn().mockResolvedValue({ verdict: "STRONG_DEAL", score: 70, reason: "ok" }) });

    const fetchMarketObservations = vi.fn(async () => ({ observations: [] }));

    const result = await analyzeShopeeAffiliateLink(AFFILIATE_URL, {
      fetcher: fetcherFor(CANONICAL_URL, jsonLdHtml(100, 150)),
      fetchMarketObservations,
    });

    expect(result.status).toBe("STRONG_DEAL");
    expect(result).toMatchObject({ evidenceType: "RETAILER_REFERENCE" });
    expect(result).not.toHaveProperty("marketBenchmark");
    expect(upsertManualShopeeDeal).toHaveBeenCalledWith(expect.objectContaining({ marketBenchmark: null, marketEvidenceType: "RETAILER_REFERENCE" }), null);
  });

  // B (task section 16): the exact production REAIM case — Shopee capture
  // succeeded, but NEITHER a retail benchmark NOR a Shopee reference price
  // exists at all. Must be MARKET_BENCHMARK_UNAVAILABLE, never the
  // misleading "No reference/original price could be read" NOT_A_DEAL.
  it("B: reports MARKET_BENCHMARK_UNAVAILABLE (never NOT_A_DEAL/NO_REFERENCE_PRICE) when no retailer is found and Shopee showed no reference price at all", async () => {
    const judge = { evaluate: vi.fn() };
    const fetchMarketObservations = vi.fn(async () => ({ observations: [] }));

    const result = await analyzeShopeeAffiliateLink(AFFILIATE_URL, {
      // No referencePrice at all — the exact REAIM Air Compressor case
      // (Shopee capture succeeded at RM296.98, no struck-through price).
      fetcher: fetcherFor(CANONICAL_URL, jsonLdHtml(296.98, undefined, "REAIM Air Compressor Engin 30L 1500W")),
      judge,
      fetchMarketObservations,
    });

    expect(result.status).toBe("MARKET_BENCHMARK_UNAVAILABLE");
    expect(result.status).not.toBe("NOT_A_DEAL");

    if (result.status === "MARKET_BENCHMARK_UNAVAILABLE") {
      expect(result.reason).not.toMatch(/reference|original/i);
      expect(result.facts.currentPrice).toBe(296.98);
    }

    expect(judge.evaluate).not.toHaveBeenCalled();
    expect(persistNormalizedListingObservation).not.toHaveBeenCalled();
  });
});
