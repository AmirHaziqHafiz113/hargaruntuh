import { beforeEach, describe, expect, it, vi } from "vitest";

const { callDeepSeekChatJSONMock } = vi.hoisted(() => ({ callDeepSeekChatJSONMock: vi.fn() }));

vi.mock("@/ai/deepseek/client", () => ({ callDeepSeekChatJSON: callDeepSeekChatJSONMock }));
vi.mock("@/ai/deepseek/config", () => ({
  getDeepSeekConfig: vi.fn(() => ({ apiKey: "test-key", model: "deepseek-v4-flash", baseUrl: "https://api.deepseek.com" })),
}));

import { createDeepSeekDealVerifier } from "./deepseek-verifier";
import type { DealVerifierInput } from "./types";

beforeEach(() => {
  callDeepSeekChatJSONMock.mockReset();
});

function makeInput(overrides: Partial<DealVerifierInput> = {}): DealVerifierInput {
  return {
    productTitle: "Samsung 65\" TV",
    retailerName: "Senheng",
    productUrl: "https://www.senheng.com.my/product/samsung-65-tv",
    sourceDealHubUrl: "https://www.senheng.com.my/hot-deals/",
    currentPrice: 3199,
    referencePrice: 4999,
    previousObservedPrice: null,
    currency: "MYR",
    currentPriceEvidence: "SCHEMA_ORG_PRICE_SPECIFICATION",
    referencePriceEvidence: "SCHEMA_ORG_LIST_PRICE",
    calculatedSavings: 1800,
    calculatedDiscountPercent: 36,
    retailerDisplayedDiscountPercent: 36,
    availability: "in_stock",
    evidence: {
      currentPriceObserved: true,
      referencePriceObserved: true,
      previousPriceObserved: false,
      appearedOnValidatedDealHub: true,
      originalPriceLabelObserved: true,
    },
    extractedLabels: ["Original Price", "Sale Price"],
    ...overrides,
  };
}

describe("createDeepSeekDealVerifier — request shape (thinking disabled, json_object, bounded tokens)", () => {
  it("sends thinking:disabled and a bounded maxOutputTokens", async () => {
    callDeepSeekChatJSONMock.mockResolvedValue({
      status: "ok",
      content: '{"verdict":"VERIFIED","confidence":95,"reason":"ok"}',
      usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
      latencyMs: 10,
    });

    await createDeepSeekDealVerifier().verify(makeInput());

    expect(callDeepSeekChatJSONMock).toHaveBeenCalledWith(
      expect.objectContaining({ thinking: { type: "disabled" }, maxOutputTokens: 500 })
    );
  });

  it("sends compact JSON evidence, never full HTML", async () => {
    callDeepSeekChatJSONMock.mockResolvedValue({
      status: "ok",
      content: '{"verdict":"VERIFIED","confidence":95,"reason":"ok"}',
      usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
      latencyMs: 10,
    });

    await createDeepSeekDealVerifier().verify(makeInput());

    const call = callDeepSeekChatJSONMock.mock.calls[0][0];

    expect(call.userPrompt).not.toContain("<html");
    expect(JSON.parse(call.userPrompt)).toMatchObject({ productTitle: "Samsung 65\" TV", currentPrice: 3199 });
  });

  it("identifies itself as aiOperation=deal_verifier to the shared DeepSeek client", async () => {
    callDeepSeekChatJSONMock.mockResolvedValue({
      status: "ok",
      content: '{"verdict":"VERIFIED","confidence":95,"reason":"ok"}',
      usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
      latencyMs: 10,
    });

    await createDeepSeekDealVerifier().verify(makeInput());

    expect(callDeepSeekChatJSONMock).toHaveBeenCalledWith(expect.objectContaining({ operation: "deal_verifier" }));
  });

  it("(Part 18) represents SCHEMA_ORG_LIST_PRICE evidence in the prompt/input sent to DeepSeek", async () => {
    callDeepSeekChatJSONMock.mockResolvedValue({
      status: "ok",
      content: '{"verdict":"VERIFIED","confidence":95,"reason":"ok"}',
      usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
      latencyMs: 10,
    });

    await createDeepSeekDealVerifier().verify(makeInput({ currentPriceEvidence: "SCHEMA_ORG_PRICE_SPECIFICATION", referencePriceEvidence: "SCHEMA_ORG_LIST_PRICE" }));

    const call = callDeepSeekChatJSONMock.mock.calls[0][0];

    expect(call.systemPrompt).toContain("SCHEMA_ORG_LIST_PRICE");
    expect(JSON.parse(call.userPrompt)).toMatchObject({
      currentPriceEvidence: "SCHEMA_ORG_PRICE_SPECIFICATION",
      referencePriceEvidence: "SCHEMA_ORG_LIST_PRICE",
    });
  });
});

describe("createDeepSeekDealVerifier — never hard-codes a verdict from evidence type alone (Part 18)", () => {
  it("SCHEMA_ORG_LIST_PRICE evidence with a mocked UNCERTAIN response still returns UNCERTAIN — the adapter never forces VERIFIED", async () => {
    callDeepSeekChatJSONMock.mockResolvedValue({
      status: "ok",
      content: '{"verdict":"UNCERTAIN","confidence":35,"reason":"Ambiguous — reference price may be an installment total"}',
      usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
      latencyMs: 10,
    });

    const outcome = await createDeepSeekDealVerifier().verify(
      makeInput({ currentPriceEvidence: "SCHEMA_ORG_PRICE_SPECIFICATION", referencePriceEvidence: "SCHEMA_ORG_LIST_PRICE" })
    );

    expect(outcome.status).toBe("ok");
    if (outcome.status === "ok") {
      expect(outcome.verdict.verdict).toBe("UNCERTAIN");
    }
  });
});

describe("createDeepSeekDealVerifier — valid structured responses", () => {
  it("parses VERIFIED", async () => {
    callDeepSeekChatJSONMock.mockResolvedValue({
      status: "ok",
      content: '{"verdict":"VERIFIED","confidence":95,"reason":"Large plausible reduction"}',
      usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
      latencyMs: 100,
    });

    const outcome = await createDeepSeekDealVerifier().verify(makeInput());

    expect(outcome.status).toBe("ok");
    if (outcome.status === "ok") {
      expect(outcome.verdict).toEqual({ verdict: "VERIFIED", confidence: 95, reason: "Large plausible reduction" });
      expect(outcome.usage.aiOperation).toBe("deal_verifier");
    }
  });

  it("parses UNCERTAIN", async () => {
    callDeepSeekChatJSONMock.mockResolvedValue({
      status: "ok",
      content: '{"verdict":"UNCERTAIN","confidence":40,"reason":"Reference price not clearly explained"}',
      usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
      latencyMs: 100,
    });

    const outcome = await createDeepSeekDealVerifier().verify(makeInput());

    expect(outcome.status).toBe("ok");
    if (outcome.status === "ok") {
      expect(outcome.verdict.verdict).toBe("UNCERTAIN");
    }
  });

  it("parses INVALID", async () => {
    callDeepSeekChatJSONMock.mockResolvedValue({
      status: "ok",
      content: '{"verdict":"INVALID","confidence":90,"reason":"Reference price looks like an installment amount"}',
      usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
      latencyMs: 100,
    });

    const outcome = await createDeepSeekDealVerifier().verify(makeInput());

    expect(outcome.status).toBe("ok");
    if (outcome.status === "ok") {
      expect(outcome.verdict.verdict).toBe("INVALID");
    }
  });

  it("clamps out-of-range confidence into 0-100", async () => {
    callDeepSeekChatJSONMock.mockResolvedValue({
      status: "ok",
      content: '{"verdict":"VERIFIED","confidence":250,"reason":"ok"}',
      usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
      latencyMs: 100,
    });

    const outcome = await createDeepSeekDealVerifier().verify(makeInput());

    expect(outcome.status).toBe("ok");
    if (outcome.status === "ok") {
      expect(outcome.verdict.confidence).toBe(100);
    }
  });
});

describe("createDeepSeekDealVerifier — degrades gracefully (Part 14)", () => {
  it("not_configured passes through", async () => {
    callDeepSeekChatJSONMock.mockResolvedValue({ status: "not_configured", latencyMs: 0 });

    const outcome = await createDeepSeekDealVerifier().verify(makeInput());

    expect(outcome.status).toBe("not_configured");
  });

  it("timeout maps to unavailable", async () => {
    callDeepSeekChatJSONMock.mockResolvedValue({ status: "timeout", reason: "timeout", latencyMs: 20000 });

    const outcome = await createDeepSeekDealVerifier().verify(makeInput());

    expect(outcome).toEqual({ status: "unavailable", reason: "timeout" });
  });

  it("429 maps to unavailable", async () => {
    callDeepSeekChatJSONMock.mockResolvedValue({ status: "rate_limited", reason: "http_429", httpStatus: 429, latencyMs: 100 });

    const outcome = await createDeepSeekDealVerifier().verify(makeInput());

    expect(outcome).toEqual({ status: "unavailable", reason: "http_429" });
  });

  it("empty_content maps to unavailable", async () => {
    callDeepSeekChatJSONMock.mockResolvedValue({ status: "invalid_response", reason: "empty_content", latencyMs: 15000 });

    const outcome = await createDeepSeekDealVerifier().verify(makeInput());

    expect(outcome).toEqual({ status: "unavailable", reason: "empty_content" });
  });

  it("malformed JSON content maps to unavailable without throwing", async () => {
    callDeepSeekChatJSONMock.mockResolvedValue({
      status: "ok",
      content: "not json {{{",
      usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
      latencyMs: 100,
    });

    const outcome = await createDeepSeekDealVerifier().verify(makeInput());

    expect(outcome).toEqual({ status: "unavailable", reason: "schema_invalid" });
  });

  it("a wrong-shaped (but valid JSON) response maps to unavailable", async () => {
    callDeepSeekChatJSONMock.mockResolvedValue({
      status: "ok",
      content: '{"foo":"bar"}',
      usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
      latencyMs: 100,
    });

    const outcome = await createDeepSeekDealVerifier().verify(makeInput());

    expect(outcome).toEqual({ status: "unavailable", reason: "schema_invalid" });
  });
});
