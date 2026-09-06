import { beforeEach, describe, expect, it, vi } from "vitest";

const { callDeepSeekChatJSONMock } = vi.hoisted(() => ({ callDeepSeekChatJSONMock: vi.fn() }));

vi.mock("@/ai/deepseek/client", () => ({ callDeepSeekChatJSON: callDeepSeekChatJSONMock }));
// market-deal-judge.ts statically imports existing-data-provider.ts, which
// imports the real supabaseAdmin singleton — every test here injects its
// own `fetchMarketObservations` override so the real provider is never
// actually CALLED, but the module still needs to LOAD without throwing on
// a missing NEXT_PUBLIC_SUPABASE_URL env var.
vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: {} }));

import { buildShopeeMarketAwareJudge, judgeShopeeDealWithMarketContext } from "./market-deal-judge";
import type { MarketPriceProviderResult } from "./market/types";

beforeEach(() => {
  callDeepSeekChatJSONMock.mockReset();
});

function okResponse(content: string) {
  return { status: "ok" as const, content, usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }, latencyMs: 10 };
}

function observation(price: number, sourceType: MarketPriceProviderResult["observations"][number]["sourceType"] = "MARKETPLACE_CURRENT_PRICE") {
  return {
    merchant: "Retailer",
    url: "https://example.my/product",
    price,
    referencePrice: null,
    availability: "in_stock" as const,
    sourceType,
    capturedAt: "2026-01-01T00:00:00.000Z",
    identityConfidence: "HIGH" as const,
  };
}

describe("judgeShopeeDealWithMarketContext", () => {
  it("sends a compact bundle (Shopee evidence + market benchmark + comparison), never raw prompts about searching the web", async () => {
    callDeepSeekChatJSONMock.mockResolvedValue(okResponse('{"verdict":"STRONG_DEAL","score":92,"reason":"Great deal."}'));

    await judgeShopeeDealWithMarketContext({
      productTitle: "Razer BlackShark V2 X",
      shopeeEvidence: { sellerOriginalPrice: 649, baseProductPrice: 92.91, sellerDiscountPercent: 85.68, voucherPrice: 88.91, voucherSavings: 4 },
      marketEvidence: {
        status: "ok",
        officialRrp: null,
        medianMarketPrice: 299,
        lowestCrediblePrice: 289,
        observationCount: 3,
        confidence: "HIGH",
        observations: [],
      },
      comparison: {
        sellerClaimedDiscountPercent: 85.68,
        marketSavingsAmount: 206.09,
        marketSavingsPercent: 68.93,
        officialRrpSavingsPercent: null,
        vsLowestCredibleSavingsPercent: 67.85,
      },
    });

    const call = callDeepSeekChatJSONMock.mock.calls[0][0];

    expect(call.operation).toBe("shopee_market_deal_judge");
    expect(call.thinking).toEqual({ type: "disabled" });

    const sentInput = JSON.parse(call.userPrompt);

    expect(sentInput).toMatchObject({
      title: "Razer BlackShark V2 X",
      shopeeEvidence: { sellerOriginalPrice: 649, baseProductPrice: 92.91 },
      malaysiaMarket: { medianMarketPrice: 299, confidence: "HIGH" },
    });
    expect(call.systemPrompt).not.toMatch(/search (the )?(web|internet|google)/i);
  });

  it("returns the parsed verdict on success", async () => {
    callDeepSeekChatJSONMock.mockResolvedValue(okResponse('{"verdict":"WATCH","score":40,"reason":"Only slightly below typical price."}'));

    const verdict = await judgeShopeeDealWithMarketContext({
      productTitle: "Product",
      shopeeEvidence: { sellerOriginalPrice: 999, baseProductPrice: 299, sellerDiscountPercent: 70, voucherPrice: null, voucherSavings: null },
      marketEvidence: { status: "ok", officialRrp: null, medianMarketPrice: 309, lowestCrediblePrice: 289, observationCount: 3, confidence: "HIGH", observations: [] },
      comparison: { sellerClaimedDiscountPercent: 70, marketSavingsAmount: 10, marketSavingsPercent: 3.2, officialRrpSavingsPercent: null, vsLowestCredibleSavingsPercent: -3.5 },
    });

    expect(verdict).toEqual({ verdict: "WATCH", score: 40, reason: "Only slightly below typical price." });
  });

  it("falls back to AI_UNAVAILABLE-style WATCH/score 0 when DeepSeek is not configured", async () => {
    callDeepSeekChatJSONMock.mockResolvedValue({ status: "not_configured", latencyMs: 0 });

    const verdict = await judgeShopeeDealWithMarketContext({
      productTitle: "Product",
      shopeeEvidence: { sellerOriginalPrice: 100, baseProductPrice: 80, sellerDiscountPercent: 20, voucherPrice: null, voucherSavings: null },
      marketEvidence: { status: "INSUFFICIENT_EVIDENCE", officialRrp: null, medianMarketPrice: null, lowestCrediblePrice: null, observationCount: 0, confidence: "INSUFFICIENT_EVIDENCE", observations: [] },
      comparison: { sellerClaimedDiscountPercent: 20, marketSavingsAmount: null, marketSavingsPercent: null, officialRrpSavingsPercent: null, vsLowestCredibleSavingsPercent: null },
    });

    expect(verdict.verdict).toBe("WATCH");
    expect(verdict.score).toBe(0);
    expect(verdict.reason.startsWith("AI Deal Judge unavailable")).toBe(true);
  });
});

describe("buildShopeeMarketAwareJudge — combined judgment (task section 20 K/L/M)", () => {
  // K. Seller 999->299 (large claimed %), market median ~309 -> AI receives a SMALL real market saving.
  it("K: passes a small real-market saving to the judge when the seller's huge claimed discount barely beats the typical price", async () => {
    callDeepSeekChatJSONMock.mockResolvedValue(okResponse('{"verdict":"WATCH","score":35,"reason":"ok"}'));

    const fetchMarketObservations = vi.fn(async (): Promise<MarketPriceProviderResult> => ({ observations: [observation(309), observation(309), observation(309)] }));

    const judge = await buildShopeeMarketAwareJudge(
      { productTitle: "Razer Viper Mini", shopeeEvidence: { sellerOriginalPrice: 999, baseProductPrice: 299, sellerDiscountPercent: 70.07, voucherPrice: null, voucherSavings: null } },
      { fetchMarketObservations }
    );

    await judge.evaluate({} as never);

    const sentInput = JSON.parse(callDeepSeekChatJSONMock.mock.calls[0][0].userPrompt);

    expect(sentInput.malaysiaMarket.medianMarketPrice).toBe(309);
    expect(sentInput.comparison.marketSavingsPercent).toBeLessThan(10);
  });

  // L. Seller 649->92.91, market median 299 -> AI receives a LARGE real market saving.
  it("L: passes a large real-market saving to the judge for a genuinely strong Shopee discount", async () => {
    callDeepSeekChatJSONMock.mockResolvedValue(okResponse('{"verdict":"STRONG_DEAL","score":95,"reason":"ok"}'));

    const fetchMarketObservations = vi.fn(async (): Promise<MarketPriceProviderResult> => ({ observations: [observation(299), observation(299), observation(299)] }));

    const judge = await buildShopeeMarketAwareJudge(
      { productTitle: "Razer BlackShark V2 X", shopeeEvidence: { sellerOriginalPrice: 649, baseProductPrice: 92.91, sellerDiscountPercent: 85.68, voucherPrice: 88.91, voucherSavings: 4 } },
      { fetchMarketObservations }
    );

    await judge.evaluate({} as never);

    const sentInput = JSON.parse(callDeepSeekChatJSONMock.mock.calls[0][0].userPrompt);

    expect(sentInput.malaysiaMarket.medianMarketPrice).toBe(299);
    expect(sentInput.comparison.marketSavingsPercent).toBeGreaterThan(60);
  });

  // M. Voucher changes 92.91->88.91 but base deal qualification (sent to the judge) remains 92.91.
  it("M: the voucher-adjusted price never replaces baseProductPrice in what the judge receives", async () => {
    callDeepSeekChatJSONMock.mockResolvedValue(okResponse('{"verdict":"STRONG_DEAL","score":90,"reason":"ok"}'));

    const fetchMarketObservations = vi.fn(async (): Promise<MarketPriceProviderResult> => ({ observations: [] }));

    const judge = await buildShopeeMarketAwareJudge(
      { productTitle: "Razer BlackShark V2 X", shopeeEvidence: { sellerOriginalPrice: 649, baseProductPrice: 92.91, sellerDiscountPercent: 85.68, voucherPrice: 88.91, voucherSavings: 4 } },
      { fetchMarketObservations }
    );

    await judge.evaluate({} as never);

    const sentInput = JSON.parse(callDeepSeekChatJSONMock.mock.calls[0][0].userPrompt);

    expect(sentInput.shopeeEvidence.baseProductPrice).toBe(92.91);
  });

  it("never queries the market provider (and reports INSUFFICIENT_EVIDENCE) when product identity confidence is LOW", async () => {
    callDeepSeekChatJSONMock.mockResolvedValue(okResponse('{"verdict":"WATCH","score":30,"reason":"ok"}'));

    const fetchMarketObservations = vi.fn(async (): Promise<MarketPriceProviderResult> => ({ observations: [observation(299)] }));

    const judge = await buildShopeeMarketAwareJudge(
      { productTitle: "Generic USB Cable 1m", shopeeEvidence: { sellerOriginalPrice: 20, baseProductPrice: 10, sellerDiscountPercent: 50, voucherPrice: null, voucherSavings: null } },
      { fetchMarketObservations }
    );

    await judge.evaluate({} as never);

    expect(fetchMarketObservations).not.toHaveBeenCalled();

    const sentInput = JSON.parse(callDeepSeekChatJSONMock.mock.calls[0][0].userPrompt);

    expect(sentInput.malaysiaMarket.confidence).toBe("INSUFFICIENT_EVIDENCE");
  });
});
