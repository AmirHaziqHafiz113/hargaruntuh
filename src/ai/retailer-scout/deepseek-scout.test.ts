import { describe, expect, it, vi } from "vitest";

const { callDeepSeekChatJSONMock } = vi.hoisted(() => ({ callDeepSeekChatJSONMock: vi.fn() }));

vi.mock("@/ai/deepseek/client", () => ({ callDeepSeekChatJSON: callDeepSeekChatJSONMock }));
vi.mock("@/ai/deepseek/config", () => ({
  getDeepSeekConfig: vi.fn(() => ({ apiKey: "test-key", model: "deepseek-v4-flash", baseUrl: "https://api.deepseek.com" })),
}));

import { createDeepSeekRetailerScout } from "./deepseek-scout";
import type { RetailerScoutInput } from "./types";

function makeInput(urls: string[]): RetailerScoutInput {
  return {
    retailer: { hostname: "www.example.com" },
    candidates: urls.map((url) => ({
      url,
      pathname: new URL(url).pathname,
      pageTitle: "Deals",
      existingPageType: "sale",
      productLinkCount: 5,
      structuredProductCount: 3,
      productSignalCount: 5,
      sampleProductTitles: ["Widget"],
      discountBadgeCount: 2,
      sampleDiscounts: [20],
      anchorText: null,
      discoveryMethod: "root",
    })),
  };
}

describe("createDeepSeekRetailerScout — one batched call, never one per URL (Part I)", () => {
  it("calls callDeepSeekChatJSON exactly once for multiple candidates", async () => {
    callDeepSeekChatJSONMock.mockResolvedValue({
      status: "ok",
      content: JSON.stringify({
        verdicts: [
          { url: "https://www.example.com/hot-deals/", verdict: "WATCH", confidence: 94, reason: "Repeated discounted products" },
          { url: "https://www.example.com/clearance/", verdict: "IGNORE", confidence: 10, reason: "No real products" },
        ],
      }),
      usage: { inputTokens: 100, outputTokens: 50 },
      latencyMs: 500,
    });

    const scout = createDeepSeekRetailerScout();
    const input = makeInput(["https://www.example.com/hot-deals/", "https://www.example.com/clearance/"]);
    const outcome = await scout.scout(input);

    expect(callDeepSeekChatJSONMock).toHaveBeenCalledTimes(1);
    expect(outcome.status).toBe("ok");
    if (outcome.status === "ok") {
      expect(outcome.verdicts).toHaveLength(2);
      expect(outcome.usage.aiCalls).toBe(1);
    }
  });
});

describe("createDeepSeekRetailerScout — valid structured responses", () => {
  it("parses a WATCH verdict", async () => {
    callDeepSeekChatJSONMock.mockResolvedValue({
      status: "ok",
      content: JSON.stringify({ verdicts: [{ url: "https://www.example.com/hot-deals/", verdict: "WATCH", confidence: 91, reason: "ok" }] }),
      usage: { inputTokens: 10, outputTokens: 5 },
      latencyMs: 100,
    });

    const outcome = await createDeepSeekRetailerScout().scout(makeInput(["https://www.example.com/hot-deals/"]));

    expect(outcome.status).toBe("ok");
    if (outcome.status === "ok") {
      expect(outcome.verdicts[0]).toEqual({ url: "https://www.example.com/hot-deals/", verdict: "WATCH", confidence: 91, reason: "ok" });
    }
  });

  it("parses an IGNORE verdict", async () => {
    callDeepSeekChatJSONMock.mockResolvedValue({
      status: "ok",
      content: JSON.stringify({ verdicts: [{ url: "https://www.example.com/hot-deals/", verdict: "IGNORE", confidence: 5, reason: "terms page" }] }),
      usage: { inputTokens: 10, outputTokens: 5 },
      latencyMs: 100,
    });

    const outcome = await createDeepSeekRetailerScout().scout(makeInput(["https://www.example.com/hot-deals/"]));

    expect(outcome.status).toBe("ok");
    if (outcome.status === "ok") {
      expect(outcome.verdicts[0].verdict).toBe("IGNORE");
    }
  });

  it("clamps out-of-range confidence into 0-100", async () => {
    callDeepSeekChatJSONMock.mockResolvedValue({
      status: "ok",
      content: JSON.stringify({ verdicts: [{ url: "https://www.example.com/hot-deals/", verdict: "WATCH", confidence: 250, reason: "ok" }] }),
      usage: { inputTokens: 10, outputTokens: 5 },
      latencyMs: 100,
    });

    const outcome = await createDeepSeekRetailerScout().scout(makeInput(["https://www.example.com/hot-deals/"]));

    expect(outcome.status).toBe("ok");
    if (outcome.status === "ok") {
      expect(outcome.verdicts[0].confidence).toBe(100);
    }
  });
});

describe("createDeepSeekRetailerScout — invented URL rejected (Part H)", () => {
  it("drops an entry whose URL was never supplied as a candidate", async () => {
    callDeepSeekChatJSONMock.mockResolvedValue({
      status: "ok",
      content: JSON.stringify({
        verdicts: [{ url: "https://www.example.com/never-supplied/", verdict: "WATCH", confidence: 99, reason: "made up" }],
      }),
      usage: { inputTokens: 10, outputTokens: 5 },
      latencyMs: 100,
    });

    const outcome = await createDeepSeekRetailerScout().scout(makeInput(["https://www.example.com/hot-deals/"]));

    expect(outcome.status).toBe("ok");
    if (outcome.status === "ok") {
      expect(outcome.verdicts).toEqual([]);
    }
  });
});

describe("createDeepSeekRetailerScout — degrades gracefully (Part K)", () => {
  it("not_configured passes through", async () => {
    callDeepSeekChatJSONMock.mockResolvedValue({ status: "not_configured", latencyMs: 0 });

    const outcome = await createDeepSeekRetailerScout().scout(makeInput(["https://www.example.com/hot-deals/"]));

    expect(outcome.status).toBe("not_configured");
  });

  it("timeout maps to unavailable", async () => {
    callDeepSeekChatJSONMock.mockResolvedValue({ status: "timeout", latencyMs: 20000 });

    const outcome = await createDeepSeekRetailerScout().scout(makeInput(["https://www.example.com/hot-deals/"]));

    expect(outcome).toEqual({ status: "unavailable", reason: "timeout" });
  });

  it("429 maps to unavailable", async () => {
    callDeepSeekChatJSONMock.mockResolvedValue({ status: "rate_limited", httpStatus: 429, latencyMs: 100 });

    const outcome = await createDeepSeekRetailerScout().scout(makeInput(["https://www.example.com/hot-deals/"]));

    expect(outcome).toEqual({ status: "unavailable", reason: "rate_limited" });
  });

  it("malformed JSON content maps to unavailable without throwing", async () => {
    callDeepSeekChatJSONMock.mockResolvedValue({ status: "ok", content: "not json {{{", usage: { inputTokens: 1, outputTokens: 1 }, latencyMs: 100 });

    const outcome = await createDeepSeekRetailerScout().scout(makeInput(["https://www.example.com/hot-deals/"]));

    expect(outcome).toEqual({ status: "unavailable", reason: "invalid_response" });
  });
});
