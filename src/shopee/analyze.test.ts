import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  persistNormalizedListingObservation,
  loadMarketplaceIds,
  findExistingDeal,
  loadExistingShopeeDealSnapshot,
  upsertManualShopeeDeal,
  buildShopeeMarketAwareJudgeMock,
} = vi.hoisted(() => ({
  persistNormalizedListingObservation: vi.fn(),
  loadMarketplaceIds: vi.fn(),
  findExistingDeal: vi.fn(),
  loadExistingShopeeDealSnapshot: vi.fn(),
  upsertManualShopeeDeal: vi.fn(),
  buildShopeeMarketAwareJudgeMock: vi.fn(),
}));

vi.mock("@/ingestion/observe-listing", () => ({ persistNormalizedListingObservation }));
vi.mock("@/ingestion/repository", () => ({ loadMarketplaceIds }));
vi.mock("./deal-write", () => ({ findExistingDeal, loadExistingShopeeDealSnapshot, upsertManualShopeeDeal }));
// analyze.ts's default judge (market-deal-judge.ts) statically imports the
// existing-data-provider, which imports the real supabaseAdmin singleton —
// this throws at module-evaluation time without an env var these tests
// never set. No test here relies on the market-aware judge actually
// querying real data (they inject `judge` explicitly).
vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: {} }));
// Only the "default judge" describe block below exercises this — every
// other test in this file passes `judge` explicitly, short-circuiting
// analyze.ts's call to buildShopeeMarketAwareJudge entirely.
vi.mock("./market-deal-judge", () => ({ buildShopeeMarketAwareJudge: buildShopeeMarketAwareJudgeMock }));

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
});

describe("analyzeShopeeAffiliateLink — default judge is Malaysia-market-aware", () => {
  it("builds the market-aware judge from facts.title/currentPrice/referencePrice and threads a real marketBenchmark through to both the persisted deal and the returned result", async () => {
    const marketAwareEvaluate = vi.fn().mockResolvedValue({ verdict: "STRONG_DEAL", score: 91, reason: "Well below the typical Malaysian price." });

    buildShopeeMarketAwareJudgeMock.mockResolvedValue({
      evaluate: marketAwareEvaluate,
      marketEvidence: {
        status: "ok",
        officialRrp: null,
        medianMarketPrice: 299,
        lowestCrediblePrice: 289,
        observationCount: 3,
        confidence: "HIGH",
        observations: [
          {
            merchant: "Retailer A",
            url: "https://retailer.my/a",
            price: 289,
            referencePrice: null,
            availability: "in_stock",
            sourceType: "MARKETPLACE_CURRENT_PRICE",
            capturedAt: "2026-01-01T00:00:00.000Z",
            identityConfidence: "HIGH",
          },
        ],
      },
      comparison: {
        sellerClaimedDiscountPercent: 33.33,
        marketSavingsAmount: 199,
        marketSavingsPercent: 66.55,
        officialRrpSavingsPercent: null,
        vsLowestCredibleSavingsPercent: 65.4,
      },
    });

    const result = await analyzeShopeeAffiliateLink(AFFILIATE_URL, {
      fetcher: fetcherFor(CANONICAL_URL, jsonLdHtml(100, 150)),
    });

    expect(buildShopeeMarketAwareJudgeMock).toHaveBeenCalledWith(
      expect.objectContaining({
        productTitle: "Haier 20KG Washer",
        shopeeEvidence: expect.objectContaining({ sellerOriginalPrice: 150, baseProductPrice: 100, voucherPrice: null, voucherSavings: null }),
      })
    );
    expect(marketAwareEvaluate).toHaveBeenCalledTimes(1);

    const expectedMarketBenchmark = {
      officialRrp: null,
      medianMarketPrice: 299,
      lowestCrediblePrice: 289,
      observationCount: 3,
      confidence: "HIGH",
      observations: [{ merchant: "Retailer A", url: "https://retailer.my/a", price: 289, capturedAt: "2026-01-01T00:00:00.000Z" }],
    };

    expect(result).toMatchObject({ status: "STRONG_DEAL", marketBenchmark: expectedMarketBenchmark });
    expect(upsertManualShopeeDeal).toHaveBeenCalledWith(expect.objectContaining({ marketBenchmark: expectedMarketBenchmark }), null);
  });

  it("omits marketBenchmark from the persisted deal and the result when market evidence is INSUFFICIENT_EVIDENCE", async () => {
    buildShopeeMarketAwareJudgeMock.mockResolvedValue({
      evaluate: vi.fn().mockResolvedValue({ verdict: "STRONG_DEAL", score: 70, reason: "ok" }),
      marketEvidence: {
        status: "INSUFFICIENT_EVIDENCE",
        officialRrp: null,
        medianMarketPrice: null,
        lowestCrediblePrice: null,
        observationCount: 0,
        confidence: "INSUFFICIENT_EVIDENCE",
        observations: [],
      },
      comparison: {
        sellerClaimedDiscountPercent: 33.33,
        marketSavingsAmount: null,
        marketSavingsPercent: null,
        officialRrpSavingsPercent: null,
        vsLowestCredibleSavingsPercent: null,
      },
    });

    const result = await analyzeShopeeAffiliateLink(AFFILIATE_URL, {
      fetcher: fetcherFor(CANONICAL_URL, jsonLdHtml(100, 150)),
    });

    expect(result.status).toBe("STRONG_DEAL");
    expect(result).not.toHaveProperty("marketBenchmark");
    expect(upsertManualShopeeDeal).toHaveBeenCalledWith(expect.objectContaining({ marketBenchmark: null }), null);
  });
});
