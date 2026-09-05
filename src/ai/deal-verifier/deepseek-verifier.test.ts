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
    evidenceType: "RETAILER_REFERENCE",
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

describe("createDeepSeekDealVerifier — retailer-reference-discount policy follow-up (business rule: a retailer-declared ListPrice need not be proven prior selling history to be VERIFIED)", () => {
  it("the system prompt explicitly permits VERIFIED for a consistent RETAILER_REFERENCE_DISCOUNT without requiring historical price observation, and forbids treating 'this is a ListPrice, not proven history' alone as grounds for UNCERTAIN", async () => {
    callDeepSeekChatJSONMock.mockResolvedValue({
      status: "ok",
      content: '{"verdict":"VERIFIED","confidence":90,"reason":"ok"}',
      usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
      latencyMs: 10,
    });

    await createDeepSeekDealVerifier().verify(makeInput());

    const call = callDeepSeekChatJSONMock.mock.calls[0][0];

    expect(call.systemPrompt).toContain('evidenceType = "RETAILER_REFERENCE"');
    expect(call.systemPrompt).toContain("does NOT need its own prior price observation before verifying a retailer-reference discount");
    expect(call.systemPrompt).toContain("never sufficient grounds for UNCERTAIN");
    expect(call.systemPrompt).toContain('evidenceType = "OBSERVED_DROP"');
  });

  it("the system prompt instructs the model to never invent a cashback/voucher condition the supplied evidence does not itself mention", async () => {
    callDeepSeekChatJSONMock.mockResolvedValue({
      status: "ok",
      content: '{"verdict":"VERIFIED","confidence":90,"reason":"ok"}',
      usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
      latencyMs: 10,
    });

    await createDeepSeekDealVerifier().verify(makeInput());

    const call = callDeepSeekChatJSONMock.mock.calls[0][0];

    expect(call.systemPrompt).toContain("cashback");
    expect(call.systemPrompt).toContain("do not downgrade a clean product-level price fact just because the surrounding hub also advertises unrelated promotions");
  });

  it("production-shape test (Haier 20kg Top Load Washer Inverter, EXACT production payload — previousObservedPrice=2199 equals currentPrice): evidenceType=RETAILER_REFERENCE is sent through unambiguously alongside a coincidentally-equal previousObservedPrice, and a VERIFIED/confidence>=75 response — never rejecting on that equality — is parsed straight through", async () => {
    callDeepSeekChatJSONMock.mockResolvedValue({
      status: "ok",
      content:
        '{"verdict":"VERIFIED","confidence":90,"reason":"The retailer currently presents this exact in-stock product at RM2,199 against its declared list/reference price of RM2,999 with no contradicting evidence; previousObservedPrice is not the qualification basis for this RETAILER_REFERENCE candidate."}',
      usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
      latencyMs: 100,
    });

    const input = makeInput({
      productTitle: "Haier 20kg Top Load Washer Inverter",
      evidenceType: "RETAILER_REFERENCE",
      currentPrice: 2199,
      referencePrice: 2999,
      // The EXACT production shape: previousObservedPrice equals
      // currentPrice — this is precisely what a coincidental "no history
      // drop" reading previously caused the model to (wrongly) treat as
      // disqualifying for a RETAILER_REFERENCE candidate.
      previousObservedPrice: 2199,
      currency: "MYR",
      currentPriceEvidence: "SCHEMA_ORG_PRICE_SPECIFICATION",
      referencePriceEvidence: "SCHEMA_ORG_LIST_PRICE",
      calculatedSavings: 800,
      calculatedDiscountPercent: 27,
      availability: "in_stock",
      evidence: {
        currentPriceObserved: true,
        referencePriceObserved: true,
        previousPriceObserved: true,
        appearedOnValidatedDealHub: true,
        originalPriceLabelObserved: true,
      },
    });

    const outcome = await createDeepSeekDealVerifier().verify(input);

    const call = callDeepSeekChatJSONMock.mock.calls[0][0];
    const sentInput = JSON.parse(call.userPrompt);

    expect(sentInput).toMatchObject({
      productTitle: "Haier 20kg Top Load Washer Inverter",
      evidenceType: "RETAILER_REFERENCE",
      currentPrice: 2199,
      referencePrice: 2999,
      previousObservedPrice: 2199,
      currency: "MYR",
      currentPriceEvidence: "SCHEMA_ORG_PRICE_SPECIFICATION",
      referencePriceEvidence: "SCHEMA_ORG_LIST_PRICE",
      availability: "in_stock",
    });

    expect(outcome.status).toBe("ok");
    if (outcome.status === "ok") {
      expect(outcome.verdict.verdict).toBe("VERIFIED");
      expect(outcome.verdict.confidence).toBeGreaterThanOrEqual(75);
      expect(outcome.verdict.reason).toContain("list/reference price");
      expect(outcome.verdict.reason.toLowerCase()).not.toContain("previously sold");
    }
  });

  it("negative test: same current/reference prices but ambiguous/conflicting product-price evidence still resolves to UNCERTAIN/INVALID — proves Cheapskit is not simply trusting any crossed-out MSRP", async () => {
    callDeepSeekChatJSONMock.mockResolvedValue({
      status: "ok",
      content:
        '{"verdict":"UNCERTAIN","confidence":40,"reason":"The reference price evidence is not clearly scoped to this exact product variant, and it is unclear whether currentPrice reflects an installment amount."}',
      usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
      latencyMs: 100,
    });

    const input = makeInput({
      productTitle: "Haier 20kg Top Load Washer Inverter",
      currentPrice: 2199,
      referencePrice: 2999,
      previousObservedPrice: null,
      currency: "MYR",
      // Ambiguous provenance — HTML_PRODUCT_PRICE / HTML_STRIKETHROUGH_PRICE
      // are the weakest, least-scoped evidence tiers, standing in for
      // "conflicting/ambiguous product price evidence" in this adapter-level
      // test (the model's own judgment is mocked here; only the input shape
      // and pass-through parsing are under test).
      currentPriceEvidence: "HTML_PRODUCT_PRICE",
      referencePriceEvidence: "HTML_STRIKETHROUGH_PRICE",
      availability: "in_stock",
      evidence: {
        currentPriceObserved: true,
        referencePriceObserved: true,
        previousPriceObserved: false,
        appearedOnValidatedDealHub: true,
        originalPriceLabelObserved: true,
      },
    });

    const outcome = await createDeepSeekDealVerifier().verify(input);

    expect(outcome.status).toBe("ok");
    if (outcome.status === "ok") {
      expect(["UNCERTAIN", "INVALID"]).toContain(outcome.verdict.verdict);
    }
  });

  it("observed-drop regression test: evidenceType=OBSERVED_DROP with previousObservedPrice=2999 -> currentPrice=2199 still verifies normally — the qualification basis for THIS evidence type is unchanged", async () => {
    callDeepSeekChatJSONMock.mockResolvedValue({
      status: "ok",
      content: '{"verdict":"VERIFIED","confidence":92,"reason":"Cheapskit itself observed this exact product previously at RM2,999; the price genuinely dropped to RM2,199."}',
      usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
      latencyMs: 100,
    });

    const input = makeInput({
      evidenceType: "OBSERVED_DROP",
      currentPrice: 2199,
      referencePrice: null,
      previousObservedPrice: 2999,
      currentPriceEvidence: "SCHEMA_ORG_PRICE_SPECIFICATION",
      referencePriceEvidence: "PREVIOUS_OBSERVED_PRICE",
      evidence: {
        currentPriceObserved: true,
        referencePriceObserved: false,
        previousPriceObserved: true,
        appearedOnValidatedDealHub: true,
        originalPriceLabelObserved: false,
      },
    });

    const outcome = await createDeepSeekDealVerifier().verify(input);

    const sentInput = JSON.parse(callDeepSeekChatJSONMock.mock.calls[0][0].userPrompt);

    expect(sentInput).toMatchObject({ evidenceType: "OBSERVED_DROP", previousObservedPrice: 2999 });
    expect(outcome.status).toBe("ok");
    if (outcome.status === "ok") {
      expect(outcome.verdict.verdict).toBe("VERIFIED");
    }
  });
});

describe("createDeepSeekDealVerifier — payload/prompt contract test (task item 10: mocking a VERIFIED response alone does not prove the input contract)", () => {
  it("serializes an unambiguous evidenceType=RETAILER_REFERENCE for the production shape, and the system prompt itself states the strict RETAILER_REFERENCE contract in substance", async () => {
    callDeepSeekChatJSONMock.mockResolvedValue({
      status: "ok",
      content: '{"verdict":"VERIFIED","confidence":90,"reason":"ok"}',
      usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
      latencyMs: 10,
    });

    const input = makeInput({
      evidenceType: "RETAILER_REFERENCE",
      currentPrice: 2199,
      referencePrice: 2999,
      previousObservedPrice: 2199,
    });

    await createDeepSeekDealVerifier().verify(input);

    const call = callDeepSeekChatJSONMock.mock.calls[0][0];
    const sentInput = JSON.parse(call.userPrompt);

    // Unambiguous, machine-readable qualification basis — never left for
    // the model to infer from prices/evidence tiers alone.
    expect(sentInput.evidenceType).toBe("RETAILER_REFERENCE");

    // The prompt itself states the strict contract this production
    // incident violated: referencePrice (never previousObservedPrice) is
    // the qualification basis for this evidence type, and an equality
    // between currentPrice and previousObservedPrice must never be treated
    // as disqualifying.
    expect(call.systemPrompt).toContain("referencePrice is the qualification basis");
    expect(call.systemPrompt).toContain("previousObservedPrice, if supplied at all, is NOT the qualification basis");
    expect(call.systemPrompt).toContain("do NOT reject or downgrade the deal because currentPrice happens to equal previousObservedPrice");
    expect(call.systemPrompt).toContain("Do not describe or characterize this evidence as an \"observed price drop\"");
    expect(call.systemPrompt).toContain("computed DETERMINISTICALLY by Cheapskit's code");
  });

  it("serializes an unambiguous evidenceType=OBSERVED_DROP, with previousObservedPrice present as the real qualification basis for that path", async () => {
    callDeepSeekChatJSONMock.mockResolvedValue({
      status: "ok",
      content: '{"verdict":"VERIFIED","confidence":90,"reason":"ok"}',
      usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
      latencyMs: 10,
    });

    const input = makeInput({ evidenceType: "OBSERVED_DROP", previousObservedPrice: 2999, referencePriceEvidence: "PREVIOUS_OBSERVED_PRICE" });

    await createDeepSeekDealVerifier().verify(input);

    const sentInput = JSON.parse(callDeepSeekChatJSONMock.mock.calls[0][0].userPrompt);

    expect(sentInput.evidenceType).toBe("OBSERVED_DROP");
    expect(sentInput.previousObservedPrice).toBe(2999);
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
