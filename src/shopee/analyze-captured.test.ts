import { beforeEach, describe, expect, it, vi } from "vitest";

const { persistNormalizedListingObservation, loadMarketplaceIds, findExistingDeal, loadExistingShopeeDealSnapshot, upsertManualShopeeDeal } =
  vi.hoisted(() => ({
    persistNormalizedListingObservation: vi.fn(),
    loadMarketplaceIds: vi.fn(),
    findExistingDeal: vi.fn(),
    loadExistingShopeeDealSnapshot: vi.fn(),
    upsertManualShopeeDeal: vi.fn(),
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

import { analyzeCapturedShopeeFacts } from "./analyze-captured";
import type { BoundedFetchResult } from "./http";
import type { RawCapturedShopeeFacts } from "./validate-captured-facts";

const SHOPEE_MARKETPLACE_ID = "11111111-1111-1111-1111-111111111111";
const LISTING_ID = "22222222-2222-2222-2222-222222222222";
const DEAL_ID = "33333333-3333-3333-3333-333333333333";

const AFFILIATE_URL = "https://s.shopee.com.my/an.abcXYZ?aff_sub=CampaignX";
const RESOLVED_PRODUCT_URL = "https://shopee.com.my/opaanlp/1782513713/42534045317";

function fetcherFor(finalUrl: string) {
  return async (): Promise<BoundedFetchResult> => ({ ok: true, finalUrl, status: 200, html: "<html></html>", hops: [] });
}

const VALID_CAPTURE: RawCapturedShopeeFacts = {
  shopId: "1782513713",
  itemId: "42534045317",
  title: "Haier 20KG Washer",
  currentPrice: 100,
  referencePrice: 150,
  currency: "MYR",
  availability: "in_stock",
  imageUrl: "https://cf.shopee.com.my/file/washer.jpg",
  canonicalUrl: RESOLVED_PRODUCT_URL,
};

beforeEach(() => {
  vi.clearAllMocks();
  loadMarketplaceIds.mockResolvedValue(new Map([["shopee", SHOPEE_MARKETPLACE_ID]]));
  findExistingDeal.mockResolvedValue(null);
  loadExistingShopeeDealSnapshot.mockResolvedValue(null);
  persistNormalizedListingObservation.mockResolvedValue({ ok: true, listingId: LISTING_ID, created: true, priceChanged: true });
  upsertManualShopeeDeal.mockResolvedValue({ dealId: DEAL_ID, alreadyExisted: false });
});

describe("analyzeCapturedShopeeFacts", () => {
  it("Q: matching captured facts + resolved identity run the deterministic filter then DealJudge, activating a deal", async () => {
    const judge = { evaluate: vi.fn().mockResolvedValue({ verdict: "STRONG_DEAL", score: 85, reason: "Meaningful discount." }) };

    const result = await analyzeCapturedShopeeFacts(
      { affiliateUrl: AFFILIATE_URL, capture: VALID_CAPTURE },
      { fetcher: fetcherFor(RESOLVED_PRODUCT_URL), judge }
    );

    expect(judge.evaluate).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ status: "STRONG_DEAL", dealId: DEAL_ID, listingId: LISTING_ID, score: 85 });

    // The affiliate URL preserved exactly; the canonical URL comes from the
    // server's OWN resolution, never the extension's claimed canonicalUrl.
    expect(persistNormalizedListingObservation).toHaveBeenCalledWith(
      expect.objectContaining({ affiliateUrl: AFFILIATE_URL, productUrl: RESOLVED_PRODUCT_URL })
    );
  });

  it("R: captured IDs that mismatch the affiliate link's resolved identity are rejected before any AI call", async () => {
    const judge = { evaluate: vi.fn() };

    const result = await analyzeCapturedShopeeFacts(
      { affiliateUrl: AFFILIATE_URL, capture: { ...VALID_CAPTURE, itemId: "99999999999" } },
      { fetcher: fetcherFor(RESOLVED_PRODUCT_URL), judge }
    );

    expect(result).toMatchObject({ status: "CAPTURE_IDENTITY_MISMATCH" });
    expect(judge.evaluate).not.toHaveBeenCalled();
    expect(persistNormalizedListingObservation).not.toHaveBeenCalled();
  });

  it("R: a shopId mismatch is also rejected before any AI call", async () => {
    const judge = { evaluate: vi.fn() };

    const result = await analyzeCapturedShopeeFacts(
      { affiliateUrl: AFFILIATE_URL, capture: { ...VALID_CAPTURE, shopId: "000000" } },
      { fetcher: fetcherFor(RESOLVED_PRODUCT_URL), judge }
    );

    expect(result).toMatchObject({ status: "CAPTURE_IDENTITY_MISMATCH" });
    expect(judge.evaluate).not.toHaveBeenCalled();
  });

  it("S: a weak discount is filtered out before any AI call", async () => {
    const judge = { evaluate: vi.fn() };

    const result = await analyzeCapturedShopeeFacts(
      { affiliateUrl: AFFILIATE_URL, capture: { ...VALID_CAPTURE, currentPrice: 100, referencePrice: 105 } },
      { fetcher: fetcherFor(RESOLVED_PRODUCT_URL), judge }
    );

    expect(result).toMatchObject({ status: "NOT_A_DEAL", reason: "BELOW_THRESHOLD" });
    expect(judge.evaluate).not.toHaveBeenCalled();
  });

  // T (task section 1/16 B): no Shopee reference price AND no retail
  // benchmark (the exact REAIM production case: Shopee capture succeeded,
  // Cheapskit simply has no retail comparison yet) reports
  // MARKET_BENCHMARK_UNAVAILABLE — a DATA GAP, never the misleading
  // "No reference/original price could be read" NOT_A_DEAL wording.
  it("T: no trustworthy reference price AND no retail benchmark reports MARKET_BENCHMARK_UNAVAILABLE, never the misleading NOT_A_DEAL/NO_REFERENCE_PRICE wording", async () => {
    const judge = { evaluate: vi.fn() };
    const withoutReference = { ...VALID_CAPTURE, referencePrice: undefined };

    const result = await analyzeCapturedShopeeFacts(
      { affiliateUrl: AFFILIATE_URL, capture: withoutReference },
      { fetcher: fetcherFor(RESOLVED_PRODUCT_URL), judge }
    );

    expect(result).toMatchObject({ status: "MARKET_BENCHMARK_UNAVAILABLE" });

    if (result.status === "MARKET_BENCHMARK_UNAVAILABLE") {
      expect(result.reason).not.toMatch(/reference|original/i);
    }

    expect(judge.evaluate).not.toHaveBeenCalled();
  });

  function retailObservation(price: number, merchantName: string) {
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

  // A/B: Shopee price AFTER_VOUCHER with NO Shopee reference price at all,
  // but a valid retail benchmark exists — qualification must proceed via
  // the retail median, never NO_REFERENCE_PRICE.
  it("A/B: AFTER_VOUCHER price with no Shopee reference price still qualifies via the Malaysia retail median (never NO_REFERENCE_PRICE)", async () => {
    const judge = { evaluate: vi.fn().mockResolvedValue({ verdict: "STRONG_DEAL", score: 90, reason: "ok" }) };
    const fetchMarketObservations = vi.fn(async () => ({
      observations: [retailObservation(239, "Retailer A"), retailObservation(259, "Retailer B"), retailObservation(269, "Retailer C")],
    }));

    const result = await analyzeCapturedShopeeFacts(
      {
        affiliateUrl: AFFILIATE_URL,
        capture: { ...VALID_CAPTURE, currentPrice: 88.91, priceQualifier: "AFTER_VOUCHER", referencePrice: undefined },
      },
      { fetcher: fetcherFor(RESOLVED_PRODUCT_URL), judge, fetchMarketObservations }
    );

    expect(result.status).not.toBe("NOT_A_DEAL");
    expect(result.status).toBe("STRONG_DEAL");

    if (result.status !== "STRONG_DEAL") {
      throw new Error("expected STRONG_DEAL");
    }

    expect(result.facts.priceQualifier).toBe("AFTER_VOUCHER");
    expect(result.evidenceType).toBe("MALAYSIA_RETAIL_BENCHMARK");
    // realDiscountPercent = (259 - 88.91) / 259 * 100 ≈ 65.69%.
    expect(result.discountPercent).toBeCloseTo(65.69, 1);
    expect(judge.evaluate).toHaveBeenCalledTimes(1);
  });

  it("U: STRONG_DEAL uses the existing active-deal flow and the affiliate URL is exact", async () => {
    const judge = { evaluate: vi.fn().mockResolvedValue({ verdict: "STRONG_DEAL", score: 90, reason: "Great deal." }) };

    const result = await analyzeCapturedShopeeFacts(
      { affiliateUrl: AFFILIATE_URL, capture: VALID_CAPTURE },
      { fetcher: fetcherFor(RESOLVED_PRODUCT_URL), judge }
    );

    expect(result.status).toBe("STRONG_DEAL");

    if (result.status !== "STRONG_DEAL") {
      throw new Error("expected STRONG_DEAL");
    }

    expect(result.facts.affiliateUrl).toBe(AFFILIATE_URL);
    expect(upsertManualShopeeDeal).toHaveBeenCalledWith(expect.objectContaining({ currentPrice: 100, referencePrice: 150 }), null);
  });

  it("V: analysing the same captured product twice with unchanged prices reports ALREADY_EXISTS, no duplicate write", async () => {
    loadExistingShopeeDealSnapshot.mockResolvedValue({
      listingId: LISTING_ID,
      dealId: DEAL_ID,
      dealStatus: "active",
      managementSource: "manual",
      currentPrice: 100,
      referencePrice: 150,
    });
    const judge = { evaluate: vi.fn() };

    const result = await analyzeCapturedShopeeFacts(
      { affiliateUrl: AFFILIATE_URL, capture: VALID_CAPTURE },
      { fetcher: fetcherFor(RESOLVED_PRODUCT_URL), judge }
    );

    expect(result).toMatchObject({ status: "ALREADY_EXISTS", dealId: DEAL_ID, listingId: LISTING_ID });
    expect(judge.evaluate).not.toHaveBeenCalled();
    expect(persistNormalizedListingObservation).not.toHaveBeenCalled();
  });

  it("W: a different browser-visible canonical URL for the same Shopee IDs still resolves to the same product identity", async () => {
    const judge = { evaluate: vi.fn().mockResolvedValue({ verdict: "STRONG_DEAL", score: 85, reason: "Meaningful discount." }) };

    // The extension's claimed canonicalUrl differs from what the server
    // itself resolves to (e.g. a stale/alternate Shopee URL shape) — the
    // server's OWN resolution wins; identity is judged by shopId/itemId,
    // not by string-comparing canonical URLs.
    const result = await analyzeCapturedShopeeFacts(
      { affiliateUrl: AFFILIATE_URL, capture: { ...VALID_CAPTURE, canonicalUrl: "https://shopee.com.my/Some-Other-Slug-i.1782513713.42534045317" } },
      { fetcher: fetcherFor(RESOLVED_PRODUCT_URL), judge }
    );

    expect(result).toMatchObject({ status: "STRONG_DEAL" });
    expect(persistNormalizedListingObservation).toHaveBeenCalledWith(expect.objectContaining({ productUrl: RESOLVED_PRODUCT_URL }));
  });

  it("rejects an invalid affiliate URL without ever validating the capture payload", async () => {
    const judge = { evaluate: vi.fn() };

    const result = await analyzeCapturedShopeeFacts({ affiliateUrl: "not a url", capture: VALID_CAPTURE }, { judge });

    expect(result.status).toBe("INVALID_URL");
    expect(judge.evaluate).not.toHaveBeenCalled();
  });

  it("reports NEEDS_PRODUCT_DATA (not a mismatch) when the captured payload itself is structurally invalid", async () => {
    const judge = { evaluate: vi.fn() };

    const result = await analyzeCapturedShopeeFacts(
      { affiliateUrl: AFFILIATE_URL, capture: { ...VALID_CAPTURE, currentPrice: "not-a-number" } },
      { fetcher: fetcherFor(RESOLVED_PRODUCT_URL), judge }
    );

    expect(result.status).toBe("NEEDS_PRODUCT_DATA");
    expect(judge.evaluate).not.toHaveBeenCalled();
  });
});

describe("analyzeCapturedShopeeFacts — trustedIdentity (file-import identity hardening: removing affiliate shortlinks from the browser-capture path)", () => {
  const TRUSTED_IDENTITY = { shopId: "1782513713", itemId: "42534045317" };

  it("matching captured facts against the trusted identity activates a deal WITHOUT any server-side affiliate-link resolution (zero network calls)", async () => {
    const judge = { evaluate: vi.fn().mockResolvedValue({ verdict: "STRONG_DEAL", score: 85, reason: "Meaningful discount." }) };
    const fetcher = vi.fn();

    const result = await analyzeCapturedShopeeFacts(
      { affiliateUrl: AFFILIATE_URL, capture: VALID_CAPTURE, trustedIdentity: TRUSTED_IDENTITY },
      { fetcher, judge }
    );

    expect(fetcher).not.toHaveBeenCalled();
    expect(judge.evaluate).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ status: "STRONG_DEAL", dealId: DEAL_ID, listingId: LISTING_ID });
    // affiliate_url preserved exactly; product_url falls back to the
    // captured page's own final URL — there is no server-resolved URL to
    // prefer instead when the trusted-identity path is used.
    expect(persistNormalizedListingObservation).toHaveBeenCalledWith(
      expect.objectContaining({ affiliateUrl: AFFILIATE_URL, productUrl: VALID_CAPTURE.canonicalUrl })
    );
  });

  it("a captured itemId that disagrees with the trusted identity is CAPTURE_IDENTITY_MISMATCH, before any AI call and without any network call", async () => {
    const judge = { evaluate: vi.fn() };
    const fetcher = vi.fn();

    const result = await analyzeCapturedShopeeFacts(
      { affiliateUrl: AFFILIATE_URL, capture: { ...VALID_CAPTURE, itemId: "99999999999" }, trustedIdentity: TRUSTED_IDENTITY },
      { fetcher, judge }
    );

    expect(result).toMatchObject({ status: "CAPTURE_IDENTITY_MISMATCH" });
    expect(judge.evaluate).not.toHaveBeenCalled();
    expect(fetcher).not.toHaveBeenCalled();
    expect(persistNormalizedListingObservation).not.toHaveBeenCalled();
  });

  it("a captured shopId that disagrees with the trusted identity is also CAPTURE_IDENTITY_MISMATCH — never publishes the wrong product", async () => {
    const result = await analyzeCapturedShopeeFacts(
      { affiliateUrl: AFFILIATE_URL, capture: { ...VALID_CAPTURE, shopId: "000000" }, trustedIdentity: TRUSTED_IDENTITY },
      { fetcher: vi.fn() }
    );

    expect(result).toMatchObject({ status: "CAPTURE_IDENTITY_MISMATCH" });
  });

  it("structurally invalid captured facts report NEEDS_PRODUCT_DATA with the TRUSTED identity echoed back, still without any network call", async () => {
    const fetcher = vi.fn();

    const result = await analyzeCapturedShopeeFacts(
      { affiliateUrl: AFFILIATE_URL, capture: { ...VALID_CAPTURE, currentPrice: "not-a-number" }, trustedIdentity: TRUSTED_IDENTITY },
      { fetcher }
    );

    expect(fetcher).not.toHaveBeenCalled();
    expect(result.status).toBe("NEEDS_PRODUCT_DATA");

    if (result.status === "NEEDS_PRODUCT_DATA") {
      expect(result.shopId).toBe(TRUSTED_IDENTITY.shopId);
      expect(result.itemId).toBe(TRUSTED_IDENTITY.itemId);
    }
  });

  it("a weak discount is still filtered out before any AI call, exactly like the resolve-and-compare path", async () => {
    const judge = { evaluate: vi.fn() };

    const result = await analyzeCapturedShopeeFacts(
      { affiliateUrl: AFFILIATE_URL, capture: { ...VALID_CAPTURE, currentPrice: 100, referencePrice: 105 }, trustedIdentity: TRUSTED_IDENTITY },
      { fetcher: vi.fn(), judge }
    );

    expect(result).toMatchObject({ status: "NOT_A_DEAL", reason: "BELOW_THRESHOLD" });
    expect(judge.evaluate).not.toHaveBeenCalled();
  });

  it("absent trustedIdentity keeps the existing resolve-and-compare behaviour exactly as before (paste-link mode, unchanged)", async () => {
    const judge = { evaluate: vi.fn().mockResolvedValue({ verdict: "STRONG_DEAL", score: 85, reason: "Meaningful discount." }) };
    const fetcher = fetcherFor(RESOLVED_PRODUCT_URL);

    const result = await analyzeCapturedShopeeFacts({ affiliateUrl: AFFILIATE_URL, capture: VALID_CAPTURE }, { fetcher, judge });

    expect(result).toMatchObject({ status: "STRONG_DEAL" });
    // The server-side resolution DID run — this is the untouched, existing path.
    expect(persistNormalizedListingObservation).toHaveBeenCalledWith(expect.objectContaining({ productUrl: RESOLVED_PRODUCT_URL }));
  });
});

describe("Price Breakdown precedence — analyzeCapturedShopeeFacts (task Part A)", () => {
  // The exact production Razer example: Original RM649, Product Discount
  // -RM556.09, Shop Voucher -RM4.00, Estimated RM88.91 -> the FACTUAL
  // markdown is RM649 -> RM92.91 (never the voucher-conditional RM88.91).
  const RAZER_PRICE_BREAKDOWN = {
    originalPrice: 649,
    productDiscount: 556.09,
    shopVoucherDiscount: 4,
    voucherDiscount: 0,
    estimatedPrice: 88.91,
  };

  it("X: a valid Price Breakdown popup contributes secondary 'Shopee-listed reference' metadata (Original Price/Product Discount/voucher), but currentPrice for qualification is ALWAYS the plain captured Shopee price", async () => {
    const judge = { evaluate: vi.fn().mockResolvedValue({ verdict: "STRONG_DEAL", score: 95, reason: "Huge genuine markdown." }) };

    const result = await analyzeCapturedShopeeFacts(
      {
        affiliateUrl: AFFILIATE_URL,
        capture: { ...VALID_CAPTURE, currentPrice: 92.91, referencePrice: undefined, priceBreakdown: RAZER_PRICE_BREAKDOWN },
      },
      { fetcher: fetcherFor(RESOLVED_PRODUCT_URL), judge }
    );

    expect(result.status).toBe("STRONG_DEAL");

    if (result.status !== "STRONG_DEAL") {
      throw new Error("expected STRONG_DEAL");
    }

    // currentPrice is the plain captured Shopee price — never overridden
    // by the popup (task: "STOP trying to make Shopee's Product Discount
    // / Original Price popup a required source of truth").
    expect(result.facts.currentPrice).toBe(92.91);
    // The popup's Original Price becomes the SECONDARY "Shopee-listed
    // reference" — and, since no market benchmark exists in this test
    // (supabaseAdmin is stubbed), it is also what the deterministic
    // filter falls back to qualifying against (RETAILER_REFERENCE).
    expect(result.facts.referencePrice).toBe(649);
    expect(result.sellerOriginalPrice).toBe(649);
    expect(result.sellerProductDiscount).toBe(556.09);
    expect(result.voucherPrice).toBe(88.91);
    expect(result.voucherSavings).toBe(4);
    expect(result.evidenceType).toBe("RETAILER_REFERENCE");

    expect(upsertManualShopeeDeal).toHaveBeenCalledWith(
      expect.objectContaining({
        currentPrice: 92.91,
        referencePrice: 649,
        evidenceSource: "price_breakdown",
        sellerProductDiscount: 556.09,
        voucherPrice: 88.91,
        voucherSavings: 4,
      }),
      null
    );
  });

  it("Y: a captured-but-arithmetically-broken Price Breakdown is silently dropped as unusable secondary metadata — never blocks analysis", async () => {
    const judge = { evaluate: vi.fn().mockResolvedValue({ verdict: "STRONG_DEAL", score: 80, reason: "ok" }) };

    const result = await analyzeCapturedShopeeFacts(
      {
        affiliateUrl: AFFILIATE_URL,
        capture: {
          ...VALID_CAPTURE,
          priceBreakdown: { originalPrice: 649, productDiscount: 556.09, estimatedPrice: 500 },
        },
      },
      { fetcher: fetcherFor(RESOLVED_PRODUCT_URL), judge }
    );

    expect(result.status).toBe("STRONG_DEAL");

    if (result.status !== "STRONG_DEAL") {
      throw new Error("expected STRONG_DEAL");
    }

    // Plain captured facts (VALID_CAPTURE: 100/150) drove qualification —
    // the broken breakdown contributed nothing at all.
    expect(result.facts.currentPrice).toBe(100);
    expect(result.facts.referencePrice).toBe(150);
    expect(result.sellerProductDiscount).toBeUndefined();
    expect(result.voucherPrice).toBeUndefined();
    expect(judge.evaluate).toHaveBeenCalledTimes(1);
  });

  it("Z: a captured Price Breakdown with no genuine Product Discount is silently dropped as unusable secondary metadata — never blocks analysis", async () => {
    const judge = { evaluate: vi.fn().mockResolvedValue({ verdict: "STRONG_DEAL", score: 80, reason: "ok" }) };

    const result = await analyzeCapturedShopeeFacts(
      {
        affiliateUrl: AFFILIATE_URL,
        capture: { ...VALID_CAPTURE, priceBreakdown: { originalPrice: 649, productDiscount: 0, voucherDiscount: 20 } },
      },
      { fetcher: fetcherFor(RESOLVED_PRODUCT_URL), judge }
    );

    expect(result.status).toBe("STRONG_DEAL");

    if (result.status !== "STRONG_DEAL") {
      throw new Error("expected STRONG_DEAL");
    }

    expect(result.facts.currentPrice).toBe(100);
    expect(result.sellerProductDiscount).toBeUndefined();
    expect(judge.evaluate).toHaveBeenCalledTimes(1);
  });

  it("falls back to the plain struck-through price when no Price Breakdown was captured at all (field absent)", async () => {
    const judge = { evaluate: vi.fn().mockResolvedValue({ verdict: "STRONG_DEAL", score: 85, reason: "ok" }) };

    const result = await analyzeCapturedShopeeFacts(
      { affiliateUrl: AFFILIATE_URL, capture: VALID_CAPTURE },
      { fetcher: fetcherFor(RESOLVED_PRODUCT_URL), judge }
    );

    expect(result.status).toBe("STRONG_DEAL");
    expect(upsertManualShopeeDeal).toHaveBeenCalledWith(
      expect.objectContaining({ currentPrice: 100, referencePrice: 150, evidenceSource: undefined }),
      null
    );
  });
});

describe("analyzeCapturedShopeeFacts — DISCOVER_IDENTITY_CAPTURE (server could not resolve identity at all)", () => {
  // The exact production case: https://s.shopee.com.my/9zxWtA5oTZ resolves
  // (server-side) to a Shopee category page with no identifiable product —
  // BROWSER_RESOLUTION_REQUIRED from analyze.ts. The admin's browser
  // capture separately discovered the real product page.
  const PRODUCTION_AFFILIATE_URL = "https://s.shopee.com.my/9zxWtA5oTZ";
  const CATEGORY_URL =
    "https://shopee.com.my/Health-Beauty-cat.11000168?mmp_pid=affiliate_int_1-13022017&utm_source=an_18332983801";
  const DISCOVERED_PRODUCT_URL = "https://shopee.com.my/product/1782513713/42534045317";

  const DISCOVERED_CAPTURE: RawCapturedShopeeFacts = {
    shopId: "1782513713",
    itemId: "42534045317",
    title: "Razer BlackShark V2 X",
    currentPrice: 92.91,
    referencePrice: 649,
    currency: "MYR",
    availability: "in_stock",
    imageUrl: null,
    canonicalUrl: DISCOVERED_PRODUCT_URL,
  };

  it("G: accepts a captured canonicalUrl of /product/{shopId}/{itemId} whose independently-parsed ids exactly match the captured ids", async () => {
    const judge = { evaluate: vi.fn().mockResolvedValue({ verdict: "STRONG_DEAL", score: 90, reason: "ok" }) };

    const result = await analyzeCapturedShopeeFacts(
      { affiliateUrl: PRODUCTION_AFFILIATE_URL, capture: DISCOVERED_CAPTURE },
      { fetcher: fetcherFor(CATEGORY_URL), judge }
    );

    expect(result.status).toBe("STRONG_DEAL");
    expect(persistNormalizedListingObservation).toHaveBeenCalledWith(
      expect.objectContaining({ externalProductId: "42534045317", externalMerchantId: "1782513713", productUrl: DISCOVERED_PRODUCT_URL })
    );
  });

  it("H: a captured canonicalUrl whose independently-parsed ids do NOT match the captured shopId/itemId is refused as CAPTURE_IDENTITY_MISMATCH", async () => {
    const judge = { evaluate: vi.fn() };
    const mismatchedCapture: RawCapturedShopeeFacts = { ...DISCOVERED_CAPTURE, shopId: "999999999" };

    const result = await analyzeCapturedShopeeFacts(
      { affiliateUrl: PRODUCTION_AFFILIATE_URL, capture: mismatchedCapture },
      { fetcher: fetcherFor(CATEGORY_URL), judge }
    );

    expect(result).toMatchObject({ status: "CAPTURE_IDENTITY_MISMATCH" });
    expect(judge.evaluate).not.toHaveBeenCalled();
    expect(persistNormalizedListingObservation).not.toHaveBeenCalled();
  });

  it("rejects a captured canonicalUrl that doesn't even parse to a recognised Shopee product pattern — never trusts the extension's bare claimed ids", async () => {
    const judge = { evaluate: vi.fn() };
    const badUrlCapture: RawCapturedShopeeFacts = { ...DISCOVERED_CAPTURE, canonicalUrl: "https://shopee.com.my/some-random-page" };

    const result = await analyzeCapturedShopeeFacts(
      { affiliateUrl: PRODUCTION_AFFILIATE_URL, capture: badUrlCapture },
      { fetcher: fetcherFor(CATEGORY_URL), judge }
    );

    expect(result).toMatchObject({ status: "CAPTURE_IDENTITY_MISMATCH" });
    expect(judge.evaluate).not.toHaveBeenCalled();
  });

  it("rejects a captured canonicalUrl on a non-recognised (non-Shopee) hostname", async () => {
    const judge = { evaluate: vi.fn() };
    const foreignUrlCapture: RawCapturedShopeeFacts = { ...DISCOVERED_CAPTURE, canonicalUrl: "https://evil.example.com/product/1782513713/42534045317" };

    const result = await analyzeCapturedShopeeFacts(
      { affiliateUrl: PRODUCTION_AFFILIATE_URL, capture: foreignUrlCapture },
      { fetcher: fetcherFor(CATEGORY_URL), judge }
    );

    expect(result).toMatchObject({ status: "CAPTURE_IDENTITY_MISMATCH" });
  });

  it("J: the original affiliate URL is preserved byte-for-byte, never replaced by the discovered product page's own URL", async () => {
    const judge = { evaluate: vi.fn().mockResolvedValue({ verdict: "STRONG_DEAL", score: 90, reason: "ok" }) };

    const result = await analyzeCapturedShopeeFacts(
      { affiliateUrl: PRODUCTION_AFFILIATE_URL, capture: DISCOVERED_CAPTURE },
      { fetcher: fetcherFor(CATEGORY_URL), judge }
    );

    expect(result.status).toBe("STRONG_DEAL");

    if (result.status === "STRONG_DEAL") {
      expect(result.facts.affiliateUrl).toBe(PRODUCTION_AFFILIATE_URL);
      expect(result.facts.canonicalUrl).toBe(DISCOVERED_PRODUCT_URL);
    }

    expect(persistNormalizedListingObservation).toHaveBeenCalledWith(expect.objectContaining({ affiliateUrl: PRODUCTION_AFFILIATE_URL }));
  });

  it("structurally invalid captured facts still report NEEDS_PRODUCT_DATA, with shopId/itemId omitted (the server never had a prior identity to echo)", async () => {
    const judge = { evaluate: vi.fn() };
    const brokenCapture: RawCapturedShopeeFacts = { ...DISCOVERED_CAPTURE, currentPrice: "not-a-number" };

    const result = await analyzeCapturedShopeeFacts(
      { affiliateUrl: PRODUCTION_AFFILIATE_URL, capture: brokenCapture },
      { fetcher: fetcherFor(CATEGORY_URL), judge }
    );

    expect(result.status).toBe("NEEDS_PRODUCT_DATA");

    if (result.status === "NEEDS_PRODUCT_DATA") {
      expect(result.shopId).toBeUndefined();
      expect(result.itemId).toBeUndefined();
    }
  });
});
