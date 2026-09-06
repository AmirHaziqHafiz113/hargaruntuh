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

import { analyzeCartCapturedShopeeFacts } from "./analyze-cart-captured";
import type { BoundedFetchResult } from "./http";
import type { RawShopeeCartFacts } from "./validate-cart-facts";

const SHOPEE_MARKETPLACE_ID = "11111111-1111-1111-1111-111111111111";
const LISTING_ID = "22222222-2222-2222-2222-222222222222";
const DEAL_ID = "33333333-3333-3333-3333-333333333333";

const AFFILIATE_URL = "https://s.shopee.com.my/razer-cart-check?aff_sub=CampaignX";
// resolve-link.ts (server-side) does not yet support the /product/{shopId}/{itemId}
// path shape (that was added only to the browser extension's own identity
// parser in a prior, deliberately scoped task) — use the already-supported
// /opaanlp/ shape here instead.
const RESOLVED_PRODUCT_URL = "https://shopee.com.my/opaanlp/1782513713/42534045317";

function fetcherFor(finalUrl: string) {
  return async (): Promise<BoundedFetchResult> => ({ ok: true, finalUrl, status: 200, html: "<html></html>", hops: [] });
}

const PRODUCTION_CART: RawShopeeCartFacts = {
  subtotal: 300,
  productDiscount: 180.01,
  voucherDiscount: 10,
  saved: 190.01,
  totalAmount: 109.99,
  payableSelectedCount: 1,
  quantity: 1,
};

beforeEach(() => {
  vi.clearAllMocks();
  loadMarketplaceIds.mockResolvedValue(new Map([["shopee", SHOPEE_MARKETPLACE_ID]]));
  findExistingDeal.mockResolvedValue(null);
  loadExistingShopeeDealSnapshot.mockResolvedValue(null);
  persistNormalizedListingObservation.mockResolvedValue({ ok: true, listingId: LISTING_ID, created: true, priceChanged: true });
  upsertManualShopeeDeal.mockResolvedValue({ dealId: DEAL_ID, alreadyExisted: false });
});

describe("analyzeCartCapturedShopeeFacts", () => {
  it("the exact production Razer example: referencePrice=300, currentPrice(baseProductPrice)=119.99, voucherPrice=109.99, passes the filter, calls DealJudge, and activates a deal", async () => {
    const judge = { evaluate: vi.fn().mockResolvedValue({ verdict: "STRONG_DEAL", score: 88, reason: "Meaningful discount." }) };

    const result = await analyzeCartCapturedShopeeFacts(
      { affiliateUrl: AFFILIATE_URL, title: "Razer Product", imageUrl: null, cart: PRODUCTION_CART },
      { fetcher: fetcherFor(RESOLVED_PRODUCT_URL), judge }
    );

    expect(judge.evaluate).toHaveBeenCalledTimes(1);
    expect(judge.evaluate).toHaveBeenCalledWith(expect.objectContaining({ currentPrice: 119.99, referencePrice: 300 }));

    expect(result).toMatchObject({
      status: "STRONG_DEAL",
      dealId: DEAL_ID,
      listingId: LISTING_ID,
      score: 88,
      voucherPrice: 109.99,
      voucherSavings: 10,
    });

    // J: the affiliate URL preserved exactly — never the cart/checkout/canonical URL.
    expect(persistNormalizedListingObservation).toHaveBeenCalledWith(
      expect.objectContaining({ affiliateUrl: AFFILIATE_URL, productUrl: RESOLVED_PRODUCT_URL, currentPrice: 119.99, originalPrice: 300 })
    );

    // K: normal Deals Worth Publishing flow — management_source 'manual', status 'active' — via the SAME upsertManualShopeeDeal used everywhere else.
    expect(upsertManualShopeeDeal).toHaveBeenCalledWith(
      expect.objectContaining({
        listingId: LISTING_ID,
        currentPrice: 119.99,
        referencePrice: 300,
        evidenceSource: "cart_discount",
        voucherPrice: 109.99,
        voucherSavings: 10,
      }),
      null
    );
  });

  it("B: no genuine product discount reports NO_PRODUCT_DISCOUNT before any AI call", async () => {
    const judge = { evaluate: vi.fn() };

    const result = await analyzeCartCapturedShopeeFacts(
      { affiliateUrl: AFFILIATE_URL, title: "Razer Product", imageUrl: null, cart: { subtotal: 300, productDiscount: 0, voucherDiscount: 50, payableSelectedCount: 1, quantity: 1 } },
      { fetcher: fetcherFor(RESOLVED_PRODUCT_URL), judge }
    );

    expect(result).toMatchObject({ status: "NO_PRODUCT_DISCOUNT" });
    expect(judge.evaluate).not.toHaveBeenCalled();
    expect(persistNormalizedListingObservation).not.toHaveBeenCalled();
  });

  it("C: multiple payable products reports CART_CAPTURE_AMBIGUOUS before any AI call", async () => {
    const judge = { evaluate: vi.fn() };

    const result = await analyzeCartCapturedShopeeFacts(
      { affiliateUrl: AFFILIATE_URL, title: "Razer Product", imageUrl: null, cart: { ...PRODUCTION_CART, payableSelectedCount: 2 } },
      { fetcher: fetcherFor(RESOLVED_PRODUCT_URL), judge }
    );

    expect(result).toMatchObject({ status: "CART_CAPTURE_AMBIGUOUS" });
    expect(judge.evaluate).not.toHaveBeenCalled();
  });

  it("F: an inconsistent Total Amount reports CART_CAPTURE_INCONSISTENT before any AI call", async () => {
    const judge = { evaluate: vi.fn() };

    const result = await analyzeCartCapturedShopeeFacts(
      {
        affiliateUrl: AFFILIATE_URL,
        title: "Razer Product",
        imageUrl: null,
        cart: { subtotal: 300, productDiscount: 180, voucherDiscount: 10, totalAmount: 150, payableSelectedCount: 1, quantity: 1 },
      },
      { fetcher: fetcherFor(RESOLVED_PRODUCT_URL), judge }
    );

    expect(result).toMatchObject({ status: "CART_CAPTURE_INCONSISTENT" });
    expect(judge.evaluate).not.toHaveBeenCalled();
  });

  it("rejects a cart-reported identity that mismatches the server's own resolved identity, before any AI call", async () => {
    const judge = { evaluate: vi.fn() };

    const result = await analyzeCartCapturedShopeeFacts(
      { affiliateUrl: AFFILIATE_URL, title: "Razer Product", imageUrl: null, cart: { ...PRODUCTION_CART, itemShopId: "999999", itemItemId: "888888" } },
      { fetcher: fetcherFor(RESOLVED_PRODUCT_URL), judge }
    );

    expect(result).toMatchObject({ status: "CART_CAPTURE_IDENTITY_MISMATCH" });
    expect(judge.evaluate).not.toHaveBeenCalled();
  });

  it("proceeds normally when no cart identity was obtainable at all", async () => {
    const judge = { evaluate: vi.fn().mockResolvedValue({ verdict: "STRONG_DEAL", score: 80, reason: "Strong discount." }) };

    const result = await analyzeCartCapturedShopeeFacts(
      { affiliateUrl: AFFILIATE_URL, title: "Razer Product", imageUrl: null, cart: PRODUCTION_CART },
      { fetcher: fetcherFor(RESOLVED_PRODUCT_URL), judge }
    );

    expect(result.status).toBe("STRONG_DEAL");
  });

  it("never lets DealJudge see the voucher figures", async () => {
    const judge = { evaluate: vi.fn().mockResolvedValue({ verdict: "STRONG_DEAL", score: 85, reason: "ok" }) };

    await analyzeCartCapturedShopeeFacts(
      { affiliateUrl: AFFILIATE_URL, title: "Razer Product", imageUrl: null, cart: PRODUCTION_CART },
      { fetcher: fetcherFor(RESOLVED_PRODUCT_URL), judge }
    );

    const judgeInput = judge.evaluate.mock.calls[0][0];

    expect(JSON.stringify(judgeInput)).not.toContain("voucher");
    expect(JSON.stringify(judgeInput)).not.toContain("109.99");
  });

  it("rejects an invalid affiliate URL without ever validating the cart payload", async () => {
    const judge = { evaluate: vi.fn() };

    const result = await analyzeCartCapturedShopeeFacts({ affiliateUrl: "not a url", title: "Razer Product", imageUrl: null, cart: PRODUCTION_CART }, { judge });

    expect(result.status).toBe("INVALID_URL");
    expect(judge.evaluate).not.toHaveBeenCalled();
  });
});
