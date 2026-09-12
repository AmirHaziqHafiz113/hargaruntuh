import { beforeEach, describe, expect, it, vi } from "vitest";

const { callDeepSeekChatJSONMock } = vi.hoisted(() => ({ callDeepSeekChatJSONMock: vi.fn() }));

vi.mock("@/ai/deepseek/client", () => ({ callDeepSeekChatJSON: callDeepSeekChatJSONMock }));

import { buildDeskCaptionFingerprint, buildFallbackCaptions, generateDeskCaptions, validateGeneratedCaption, type DeskCaptionFacts } from "./ai-caption";

function facts(overrides: Partial<DeskCaptionFacts> = {}): DeskCaptionFacts {
  return {
    productName: "Haier 20KG Washer",
    currentPrice: 1699,
    previousPrice: 2199,
    saving: 500,
    discountPercent: 23,
    source: "SenHeng",
    category: "Appliances",
    dealReason: "Genuine price drop",
    dealScore: 85,
    destinationUrl: "https://cheapskit.com/products/haier-20kg-washer",
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("buildDeskCaptionFingerprint", () => {
  it("O: is stable for the same facts, and changes when price changes", () => {
    const a = buildDeskCaptionFingerprint(facts(), "PRICE_DROP_TODAY");
    const b = buildDeskCaptionFingerprint(facts(), "PRICE_DROP_TODAY");
    const c = buildDeskCaptionFingerprint(facts({ currentPrice: 1499 }), "PRICE_DROP_TODAY");

    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });

  it("is unaffected by floating-point display noise (rounds to the cent)", () => {
    const a = buildDeskCaptionFingerprint(facts({ currentPrice: 1699.0000001 }), "PRICE_DROP_TODAY");
    const b = buildDeskCaptionFingerprint(facts({ currentPrice: 1699 }), "PRICE_DROP_TODAY");

    expect(a).toBe(b);
  });
});

describe("validateGeneratedCaption (task section 19: fact validation)", () => {
  it("accepts a caption using only the supplied numbers", () => {
    const text = "Haier 20KG Washer is now RM1,699, down from RM2,199. Save RM500 (23% off)!";

    expect(validateGeneratedCaption(text, facts())).toBe(true);
  });

  it("Q: rejects a caption containing an unsupported/hallucinated price", () => {
    const text = "Now only RM999, the cheapest ever!";

    expect(validateGeneratedCaption(text, facts())).toBe(false);
  });

  it("rejects a hallucinated discount percent not in the supplied facts", () => {
    const text = "Save big — 50% off today!";

    expect(validateGeneratedCaption(text, facts())).toBe(false);
  });
});

describe("buildFallbackCaptions", () => {
  it("S: never throws and always returns non-empty text for every platform", () => {
    const result = buildFallbackCaptions(facts());

    expect(result.threads.length).toBeGreaterThan(0);
    expect(result.x.length).toBeGreaterThan(0);
    expect(result.tiktok.length).toBeGreaterThan(0);
  });
});

describe("generateDeskCaptions", () => {
  it("R: returns three distinct platform captions on a successful DeepSeek response", async () => {
    callDeepSeekChatJSONMock.mockResolvedValue({
      status: "ok",
      content: JSON.stringify({
        threads: "Big price drop on the Haier 20KG Washer — now RM1,699 (was RM2,199). Save RM500 (23% off). Check it out here.",
        x: "Haier 20KG Washer now RM1,699 (was RM2,199, save RM500). Link below.",
        tiktok: "Washer deal alert! RM1,699 now. #Cheapskit #Deals",
      }),
      latencyMs: 100,
    });

    const result = await generateDeskCaptions(facts());

    expect(result.source).toBe("deepseek");
    expect(result.captions.threads).not.toBe(result.captions.x);
    expect(result.captions.x).not.toBe(result.captions.tiktok);
  });

  it("P: falls back to deterministic copy when DeepSeek is unavailable — never throws, never blocks", async () => {
    callDeepSeekChatJSONMock.mockResolvedValue({ status: "network_error", reason: "network_error", latencyMs: 5 });

    const result = await generateDeskCaptions(facts());

    expect(result.source).toBe("fallback");
    expect(result.captions.threads.length).toBeGreaterThan(0);
  });

  it("falls back when DeepSeek returns invalid JSON", async () => {
    callDeepSeekChatJSONMock.mockResolvedValue({ status: "ok", content: "not json at all", latencyMs: 5 });

    const result = await generateDeskCaptions(facts());

    expect(result.source).toBe("fallback");
  });

  it("Q: falls back to deterministic copy when the AI output contains a hallucinated number", async () => {
    callDeepSeekChatJSONMock.mockResolvedValue({
      status: "ok",
      content: JSON.stringify({
        threads: "Now only RM999! Cheapest ever.",
        x: "RM1,699, was RM2,199.",
        tiktok: "Deal! #Cheapskit",
      }),
      latencyMs: 100,
    });

    const result = await generateDeskCaptions(facts());

    expect(result.source).toBe("fallback");
  });

  it("falls back when DeepSeek throws unexpectedly", async () => {
    callDeepSeekChatJSONMock.mockRejectedValue(new Error("boom"));

    await expect(generateDeskCaptions(facts())).resolves.toMatchObject({ source: "fallback" });
  });
});
