import { beforeEach, describe, expect, it, vi } from "vitest";

const { callDeepSeekChatJSONMock } = vi.hoisted(() => ({ callDeepSeekChatJSONMock: vi.fn() }));

vi.mock("@/ai/deepseek/client", () => ({ callDeepSeekChatJSON: callDeepSeekChatJSONMock }));
vi.mock("@/ai/deepseek/config", () => ({
  getDeepSeekConfig: vi.fn(() => ({ apiKey: "test-key", model: "deepseek-v4-flash", baseUrl: "https://api.deepseek.com" })),
}));

import { createDeepSeekDealJudge } from "./deepseek-judge";
import { getAiDealJudgeMinScore } from "./config";
import type { DealJudgeInput } from "@/watcher/types";

beforeEach(() => {
  callDeepSeekChatJSONMock.mockReset();
});

function makeInput(overrides: Partial<DealJudgeInput> = {}): DealJudgeInput {
  return {
    product: { externalProductId: "p-1", title: "Samsung 65\" TV", productUrl: "https://x.com/p/1", brand: "Samsung" },
    currentPrice: 3199,
    referencePrice: 4999,
    discountPercent: 36,
    savingsAmount: 1800,
    availability: "in_stock",
    retailer: { sourceId: "source-1", marketplaceSlug: "senheng", name: "Senheng" },
    provenance: { watchPageUrl: "https://senheng.com.my/hot-deals/" },
    affiliateAvailable: true,
    evidenceType: "RETAILER_REFERENCE",
    eventType: "NEW_DEAL",
    ...overrides,
  };
}

describe("createDeepSeekDealJudge — request shape (thinking disabled, json_object, bounded tokens, compact input)", () => {
  it("sends a compact object, never raw HTML, never the full DealJudgeInput verbatim", async () => {
    callDeepSeekChatJSONMock.mockResolvedValue({
      status: "ok",
      content: '{"verdict":"STRONG_DEAL","score":91,"reason":"ok"}',
      usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
      latencyMs: 10,
    });

    await createDeepSeekDealJudge().evaluate(makeInput());

    const call = callDeepSeekChatJSONMock.mock.calls[0][0];

    expect(call.thinking).toEqual({ type: "disabled" });
    expect(call.maxOutputTokens).toBe(500);
    expect(call.operation).toBe("deal_judge");
    const sentInput = JSON.parse(call.userPrompt);

    expect(sentInput).toEqual({
      title: "Samsung 65\" TV",
      retailer: "Senheng",
      categoryIfKnown: null,
      currentPrice: 3199,
      referencePrice: 4999,
      previousObservedPrice: null,
      savings: 1800,
      discountPercent: 36,
      retailerDisplayedDiscount: null,
      availability: "in_stock",
      affiliateAvailable: true,
      evidenceType: "RETAILER_REFERENCE",
      eventType: "NEW_DEAL",
    });
    // productUrl/sourceId/provenance/brand deliberately never sent.
    expect(call.userPrompt).not.toContain("productUrl");
    expect(call.userPrompt).not.toContain("sourceId");
  });
});

describe("createDeepSeekDealJudge — retailer-reference-discount policy follow-up: a candidate must not lose STRONG_DEAL merely because evidenceType is RETAILER_REFERENCE", () => {
  it("the system prompt explicitly forbids scoring/verdict penalties for evidenceType='RETAILER_REFERENCE' vs 'OBSERVED_DROP'", async () => {
    callDeepSeekChatJSONMock.mockResolvedValue({
      status: "ok",
      content: '{"verdict":"STRONG_DEAL","score":85,"reason":"ok"}',
      usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
      latencyMs: 10,
    });

    await createDeepSeekDealJudge().evaluate(makeInput());

    const call = callDeepSeekChatJSONMock.mock.calls[0][0];

    expect(call.systemPrompt).toContain("RETAILER_REFERENCE");
    expect(call.systemPrompt).toContain("must NEVER lose STRONG_DEAL");
    expect(call.systemPrompt).toContain("exactly as publishable as an observed price drop");
  });

  it("production-shape test: fresh reverification (current=2199, reference=2999, saving=800, discount≈26.7%, RETAILER_REFERENCE evidence, no contradiction) is capable of returning STRONG_DEAL with score >= the existing activation threshold, without requiring previousObservedPrice", async () => {
    callDeepSeekChatJSONMock.mockResolvedValue({
      status: "ok",
      content:
        '{"verdict":"STRONG_DEAL","score":88,"reason":"RM800 savings (~26.7% off the retailer\'s declared list price) on a major appliance is a meaningful, publishable discount."}',
      usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
      latencyMs: 100,
    });

    const input = makeInput({
      product: { externalProductId: "haier-washer-1", title: "Haier 20kg Top Load Washer Inverter", productUrl: "https://senheng.com.my/p/haier-washer", brand: "Haier" },
      currentPrice: 2199,
      referencePrice: 2999,
      discountPercent: 26.7,
      savingsAmount: 800,
      previousObservedPrice: null,
      availability: "in_stock",
      evidenceType: "RETAILER_REFERENCE",
      eventType: "NEW_DEAL",
    });

    const verdict = await createDeepSeekDealJudge().evaluate(input);

    const sentInput = JSON.parse(callDeepSeekChatJSONMock.mock.calls[0][0].userPrompt);

    expect(sentInput.previousObservedPrice).toBeNull();
    expect(sentInput.evidenceType).toBe("RETAILER_REFERENCE");
    expect(verdict.verdict).toBe("STRONG_DEAL");
    expect(verdict.score).toBeGreaterThanOrEqual(getAiDealJudgeMinScore());
  });
});

describe("createDeepSeekDealJudge — valid structured responses", () => {
  it("parses STRONG_DEAL", async () => {
    callDeepSeekChatJSONMock.mockResolvedValue({
      status: "ok",
      content: '{"verdict":"STRONG_DEAL","score":91,"reason":"Large meaningful reduction on a high-value product."}',
      usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
      latencyMs: 100,
    });

    const verdict = await createDeepSeekDealJudge().evaluate(makeInput());

    expect(verdict).toEqual({ verdict: "STRONG_DEAL", score: 91, reason: "Large meaningful reduction on a high-value product." });
  });

  it("parses WATCH", async () => {
    callDeepSeekChatJSONMock.mockResolvedValue({
      status: "ok",
      content: '{"verdict":"WATCH","score":55,"reason":"Modest but plausible saving."}',
      usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
      latencyMs: 100,
    });

    const verdict = await createDeepSeekDealJudge().evaluate(makeInput());

    expect(verdict.verdict).toBe("WATCH");
  });

  it("parses IGNORE for a technically-discounted but trivial saving", async () => {
    callDeepSeekChatJSONMock.mockResolvedValue({
      status: "ok",
      content: '{"verdict":"IGNORE","score":10,"reason":"Trivial RM2 saving despite the percentage."}',
      usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
      latencyMs: 100,
    });

    const verdict = await createDeepSeekDealJudge().evaluate(
      makeInput({ currentPrice: 17.9, referencePrice: 19.9, discountPercent: 10, savingsAmount: 2 })
    );

    expect(verdict.verdict).toBe("IGNORE");
  });

  it("clamps out-of-range score into 0-100", async () => {
    callDeepSeekChatJSONMock.mockResolvedValue({
      status: "ok",
      content: '{"verdict":"STRONG_DEAL","score":250,"reason":"ok"}',
      usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
      latencyMs: 100,
    });

    const verdict = await createDeepSeekDealJudge().evaluate(makeInput());

    expect(verdict.score).toBe(100);
  });
});

describe("createDeepSeekDealJudge — degrades to WATCH, never STRONG_DEAL/activation, on AI failure (Part 14)", () => {
  it("not_configured -> WATCH score 0", async () => {
    callDeepSeekChatJSONMock.mockResolvedValue({ status: "not_configured", latencyMs: 0 });

    const verdict = await createDeepSeekDealJudge().evaluate(makeInput());

    expect(verdict.verdict).toBe("WATCH");
    expect(verdict.score).toBe(0);
  });

  it("timeout -> WATCH, never IGNORE or STRONG_DEAL", async () => {
    callDeepSeekChatJSONMock.mockResolvedValue({ status: "timeout", reason: "timeout", latencyMs: 20000 });

    const verdict = await createDeepSeekDealJudge().evaluate(makeInput());

    expect(verdict.verdict).toBe("WATCH");
  });

  it("429 -> WATCH", async () => {
    callDeepSeekChatJSONMock.mockResolvedValue({ status: "rate_limited", reason: "http_429", httpStatus: 429, latencyMs: 100 });

    const verdict = await createDeepSeekDealJudge().evaluate(makeInput());

    expect(verdict.verdict).toBe("WATCH");
  });

  it("malformed JSON -> WATCH, never throws", async () => {
    callDeepSeekChatJSONMock.mockResolvedValue({
      status: "ok",
      content: "not json {{{",
      usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
      latencyMs: 100,
    });

    const verdict = await createDeepSeekDealJudge().evaluate(makeInput());

    expect(verdict.verdict).toBe("WATCH");
    expect(verdict.score).toBe(0);
  });

  it("wrong-shaped JSON -> WATCH", async () => {
    callDeepSeekChatJSONMock.mockResolvedValue({
      status: "ok",
      content: '{"foo":"bar"}',
      usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
      latencyMs: 100,
    });

    const verdict = await createDeepSeekDealJudge().evaluate(makeInput());

    expect(verdict.verdict).toBe("WATCH");
  });
});
