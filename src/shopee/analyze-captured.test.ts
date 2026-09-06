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

  it("T: no trustworthy reference price reports NO_REFERENCE_PRICE with no AI call", async () => {
    const judge = { evaluate: vi.fn() };
    const withoutReference = { ...VALID_CAPTURE, referencePrice: undefined };

    const result = await analyzeCapturedShopeeFacts(
      { affiliateUrl: AFFILIATE_URL, capture: withoutReference },
      { fetcher: fetcherFor(RESOLVED_PRODUCT_URL), judge }
    );

    expect(result).toMatchObject({ status: "NOT_A_DEAL", reason: "NO_REFERENCE_PRICE" });
    expect(judge.evaluate).not.toHaveBeenCalled();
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

  describe("Price Breakdown precedence (task Part A)", () => {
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

    it("X: a valid Price Breakdown popup takes PRECEDENCE over the plain struck-through price, using marketplaceBasePrice (never the voucher-conditional estimate)", async () => {
      const judge = { evaluate: vi.fn().mockResolvedValue({ verdict: "STRONG_DEAL", score: 95, reason: "Huge genuine markdown." }) };

      const result = await analyzeCapturedShopeeFacts(
        {
          affiliateUrl: AFFILIATE_URL,
          // Plain page shows a much weaker (or even absent) struck-through
          // price — the popup evidence must win regardless.
          capture: { ...VALID_CAPTURE, currentPrice: 92.91, referencePrice: undefined, priceBreakdown: RAZER_PRICE_BREAKDOWN },
        },
        { fetcher: fetcherFor(RESOLVED_PRODUCT_URL), judge }
      );

      expect(result.status).toBe("STRONG_DEAL");

      if (result.status !== "STRONG_DEAL") {
        throw new Error("expected STRONG_DEAL");
      }

      expect(result.facts.currentPrice).toBe(92.91);
      expect(result.facts.referencePrice).toBe(649);
      expect(result.voucherPrice).toBe(88.91);
      expect(result.voucherSavings).toBe(4);

      expect(upsertManualShopeeDeal).toHaveBeenCalledWith(
        expect.objectContaining({
          currentPrice: 92.91,
          referencePrice: 649,
          evidenceSource: "price_breakdown",
          voucherPrice: 88.91,
          voucherSavings: 4,
        }),
        null
      );
    });

    it("Y: a captured-but-arithmetically-broken Price Breakdown is reported directly as PRICE_BREAKDOWN_INCONSISTENT, never silently falling back to the plain price", async () => {
      const judge = { evaluate: vi.fn() };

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

      expect(result).toMatchObject({ status: "PRICE_BREAKDOWN_INCONSISTENT" });
      expect(judge.evaluate).not.toHaveBeenCalled();
      expect(persistNormalizedListingObservation).not.toHaveBeenCalled();
    });

    it("Z: a captured Price Breakdown with no genuine Product Discount is reported directly as NO_PRODUCT_DISCOUNT, never silently falling back to the plain price", async () => {
      const judge = { evaluate: vi.fn() };

      const result = await analyzeCapturedShopeeFacts(
        {
          affiliateUrl: AFFILIATE_URL,
          capture: { ...VALID_CAPTURE, priceBreakdown: { originalPrice: 649, productDiscount: 0, voucherDiscount: 20 } },
        },
        { fetcher: fetcherFor(RESOLVED_PRODUCT_URL), judge }
      );

      expect(result).toMatchObject({ status: "NO_PRODUCT_DISCOUNT" });
      expect(judge.evaluate).not.toHaveBeenCalled();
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
});
