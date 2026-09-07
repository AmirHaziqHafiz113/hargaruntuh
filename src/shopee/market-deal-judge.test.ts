import { beforeEach, describe, expect, it, vi } from "vitest";

const { callDeepSeekChatJSONMock } = vi.hoisted(() => ({ callDeepSeekChatJSONMock: vi.fn() }));

vi.mock("@/ai/deepseek/client", () => ({ callDeepSeekChatJSON: callDeepSeekChatJSONMock }));

import { buildShopeeMarketJudge, judgeShopeeDealWithMarketContext } from "./market-deal-judge";

beforeEach(() => {
  callDeepSeekChatJSONMock.mockReset();
});

function okResponse(content: string) {
  return { status: "ok" as const, content, usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }, latencyMs: 10 };
}

describe("judgeShopeeDealWithMarketContext", () => {
  it("sends a compact bundle (Shopee evidence + market benchmark + comparison), never raw prompts about searching the web", async () => {
    callDeepSeekChatJSONMock.mockResolvedValue(okResponse('{"verdict":"STRONG_DEAL","score":92,"reason":"Great deal."}'));

    await judgeShopeeDealWithMarketContext({
      productTitle: "Razer BlackShark V2 X",
      shopeeEvidence: { price: 92.91, qualifier: "NORMAL", sellerOriginalPrice: 649 },
      marketEvidence: {
        status: "ok",
        officialRrp: null,
        officialRrpUrl: null,
        medianRetailPrice: 259,
        lowestRetailPrice: 239,
        retailerCount: 3,
        confidence: "HIGH",
        observations: [],
      },
      comparison: {
        sellerClaimedDiscountPercent: 85.68,
        realSavings: 166.09,
        realDiscountPercent: 64.13,
        vsRrpSavings: null,
        vsRrpDiscountPercent: null,
        vsLowestRetailSavings: 146.09,
        vsLowestRetailDiscountPercent: 61.11,
      },
    });

    const call = callDeepSeekChatJSONMock.mock.calls[0][0];

    expect(call.operation).toBe("shopee_market_deal_judge");
    expect(call.thinking).toEqual({ type: "disabled" });

    const sentInput = JSON.parse(call.userPrompt);

    expect(sentInput).toMatchObject({
      title: "Razer BlackShark V2 X",
      shopee: { price: 92.91, qualifier: "NORMAL", sellerOriginalPrice: 649 },
      malaysia: { medianRetail: 259, confidence: "HIGH" },
    });
    expect(call.systemPrompt).not.toMatch(/search (the )?(web|internet|google)/i);
  });

  it("propagates the AFTER_VOUCHER qualifier verbatim — the reason it exists is so DeepSeek treats the price as conditional", async () => {
    callDeepSeekChatJSONMock.mockResolvedValue(okResponse('{"verdict":"STRONG_DEAL","score":90,"reason":"ok"}'));

    await judgeShopeeDealWithMarketContext({
      productTitle: "Razer BlackShark V2 X",
      shopeeEvidence: { price: 88.91, qualifier: "AFTER_VOUCHER", sellerOriginalPrice: null },
      marketEvidence: {
        status: "ok",
        officialRrp: null,
        officialRrpUrl: null,
        medianRetailPrice: 259,
        lowestRetailPrice: 239,
        retailerCount: 3,
        confidence: "HIGH",
        observations: [],
      },
      comparison: {
        sellerClaimedDiscountPercent: null,
        realSavings: 170.09,
        realDiscountPercent: 65.67,
        vsRrpSavings: null,
        vsRrpDiscountPercent: null,
        vsLowestRetailSavings: 150.09,
        vsLowestRetailDiscountPercent: 62.79,
      },
    });

    const sentInput = JSON.parse(callDeepSeekChatJSONMock.mock.calls[0][0].userPrompt);

    expect(sentInput.shopee.qualifier).toBe("AFTER_VOUCHER");
    expect(sentInput.shopee.sellerOriginalPrice).toBeNull();
  });

  it("merchant names and prices ONLY are sent as sources — never a citation DeepSeek could echo as its own", async () => {
    callDeepSeekChatJSONMock.mockResolvedValue(okResponse('{"verdict":"STRONG_DEAL","score":90,"reason":"ok"}'));

    await judgeShopeeDealWithMarketContext({
      productTitle: "Razer BlackShark V2 X",
      shopeeEvidence: { price: 88.91, qualifier: "NORMAL", sellerOriginalPrice: null },
      marketEvidence: {
        status: "ok",
        officialRrp: null,
        officialRrpUrl: null,
        medianRetailPrice: 259,
        lowestRetailPrice: 239,
        retailerCount: 3,
        confidence: "HIGH",
        observations: [
          {
            merchantName: "Razer Malaysia",
            productTitle: "Razer BlackShark V2 X",
            price: 299,
            url: "https://razer.com.my/product",
            availability: "in_stock",
            sourceType: "AUTHORIZED_RETAILER",
            observedAt: "2026-01-01T00:00:00.000Z",
            identityConfidence: "HIGH",
          },
        ],
      },
      comparison: {
        sellerClaimedDiscountPercent: null,
        realSavings: 170.09,
        realDiscountPercent: 65.67,
        vsRrpSavings: null,
        vsRrpDiscountPercent: null,
        vsLowestRetailSavings: 150.09,
        vsLowestRetailDiscountPercent: 62.79,
      },
    });

    const sentInput = JSON.parse(callDeepSeekChatJSONMock.mock.calls[0][0].userPrompt);

    expect(sentInput.sources).toEqual([{ merchant: "Razer Malaysia", price: 299 }]);
    expect(JSON.stringify(sentInput.sources)).not.toContain("razer.com.my");
  });

  it("returns the parsed verdict on success", async () => {
    callDeepSeekChatJSONMock.mockResolvedValue(okResponse('{"verdict":"WATCH","score":40,"reason":"Only slightly below typical price."}'));

    const verdict = await judgeShopeeDealWithMarketContext({
      productTitle: "Product",
      shopeeEvidence: { price: 299, qualifier: "NORMAL", sellerOriginalPrice: 999 },
      marketEvidence: {
        status: "ok",
        officialRrp: null,
        officialRrpUrl: null,
        medianRetailPrice: 309,
        lowestRetailPrice: 289,
        retailerCount: 3,
        confidence: "HIGH",
        observations: [],
      },
      comparison: {
        sellerClaimedDiscountPercent: 70,
        realSavings: 10,
        realDiscountPercent: 3.2,
        vsRrpSavings: null,
        vsRrpDiscountPercent: null,
        vsLowestRetailSavings: -10,
        vsLowestRetailDiscountPercent: -3.5,
      },
    });

    expect(verdict).toEqual({ verdict: "WATCH", score: 40, reason: "Only slightly below typical price." });
  });

  it("falls back to AI_UNAVAILABLE-style WATCH/score 0 when DeepSeek is not configured", async () => {
    callDeepSeekChatJSONMock.mockResolvedValue({ status: "not_configured", latencyMs: 0 });

    const verdict = await judgeShopeeDealWithMarketContext({
      productTitle: "Product",
      shopeeEvidence: { price: 80, qualifier: "NORMAL", sellerOriginalPrice: 100 },
      marketEvidence: {
        status: "INSUFFICIENT_EVIDENCE",
        officialRrp: null,
        officialRrpUrl: null,
        medianRetailPrice: null,
        lowestRetailPrice: null,
        retailerCount: 0,
        confidence: "INSUFFICIENT_EVIDENCE",
        observations: [],
      },
      comparison: {
        sellerClaimedDiscountPercent: 20,
        realSavings: null,
        realDiscountPercent: null,
        vsRrpSavings: null,
        vsRrpDiscountPercent: null,
        vsLowestRetailSavings: null,
        vsLowestRetailDiscountPercent: null,
      },
    });

    expect(verdict.verdict).toBe("WATCH");
    expect(verdict.score).toBe(0);
    expect(verdict.reason.startsWith("AI Deal Judge unavailable")).toBe(true);
  });
});

describe("buildShopeeMarketJudge", () => {
  it("wraps an already-computed qualification into a DealJudge — never re-fetches, never re-computes", async () => {
    callDeepSeekChatJSONMock.mockResolvedValue(okResponse('{"verdict":"STRONG_DEAL","score":92,"reason":"ok"}'));

    const qualification = {
      marketEvidence: {
        status: "ok" as const,
        officialRrp: null,
        officialRrpUrl: null,
        medianRetailPrice: 259,
        lowestRetailPrice: 239,
        retailerCount: 3,
        confidence: "HIGH" as const,
        observations: [],
      },
      comparison: {
        sellerClaimedDiscountPercent: null,
        realSavings: 170.09,
        realDiscountPercent: 65.67,
        vsRrpSavings: null,
        vsRrpDiscountPercent: null,
        vsLowestRetailSavings: 150.09,
        vsLowestRetailDiscountPercent: 62.79,
      },
    };

    const judge = buildShopeeMarketJudge("Razer BlackShark V2 X", { price: 88.91, qualifier: "AFTER_VOUCHER", sellerOriginalPrice: null }, qualification);

    const verdict = await judge.evaluate({} as never);

    expect(verdict).toEqual({ verdict: "STRONG_DEAL", score: 92, reason: "ok" });
    expect(callDeepSeekChatJSONMock).toHaveBeenCalledTimes(1);

    const sentInput = JSON.parse(callDeepSeekChatJSONMock.mock.calls[0][0].userPrompt);

    expect(sentInput.malaysia.medianRetail).toBe(259);
    expect(sentInput.shopee.qualifier).toBe("AFTER_VOUCHER");
  });
});
