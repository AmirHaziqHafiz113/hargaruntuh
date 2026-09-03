import { beforeEach, describe, expect, it, vi } from "vitest";

const { callDeepSeekChatJSONMock } = vi.hoisted(() => ({ callDeepSeekChatJSONMock: vi.fn() }));

vi.mock("@/ai/deepseek/client", () => ({ callDeepSeekChatJSON: callDeepSeekChatJSONMock }));
vi.mock("@/ai/deepseek/config", () => ({
  getDeepSeekConfig: vi.fn(() => ({ apiKey: "test-key", model: "deepseek-v4-flash", baseUrl: "https://api.deepseek.com" })),
}));

beforeEach(() => {
  callDeepSeekChatJSONMock.mockReset();
});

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

describe("createDeepSeekRetailerScout — request shape (thinking disabled, json_object, bounded tokens)", () => {
  it("passes thinking:disabled, and the client is called with a bounded maxOutputTokens", async () => {
    callDeepSeekChatJSONMock.mockResolvedValue({
      status: "ok",
      content: JSON.stringify({ results: [] }),
      usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
      latencyMs: 10,
    });

    await createDeepSeekRetailerScout().scout(makeInput(["https://www.example.com/hot-deals/"]));

    expect(callDeepSeekChatJSONMock).toHaveBeenCalledWith(
      expect.objectContaining({ thinking: { type: "disabled" }, maxOutputTokens: 2500 })
    );
  });

  it("identifies itself as aiOperation=retailer_scout to the shared DeepSeek client", async () => {
    callDeepSeekChatJSONMock.mockResolvedValue({
      status: "ok",
      content: JSON.stringify({ results: [] }),
      usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
      latencyMs: 10,
    });

    await createDeepSeekRetailerScout().scout(makeInput(["https://www.example.com/hot-deals/"]));

    expect(callDeepSeekChatJSONMock).toHaveBeenCalledWith(expect.objectContaining({ operation: "retailer_scout" }));
  });
});

describe("createDeepSeekRetailerScout — one batched call, never one per URL (Part I)", () => {
  it("calls callDeepSeekChatJSON exactly once for multiple candidates", async () => {
    callDeepSeekChatJSONMock.mockResolvedValue({
      status: "ok",
      content: JSON.stringify({
        results: [
          { url: "https://www.example.com/hot-deals/", verdict: "WATCH", confidence: 94, reason: "Repeated discounted products" },
          { url: "https://www.example.com/clearance/", verdict: "IGNORE", confidence: 10, reason: "No real products" },
        ],
      }),
      usage: { inputTokens: 100, outputTokens: 50, totalTokens: 150 },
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

describe("createDeepSeekRetailerScout — valid structured responses (results schema)", () => {
  it("parses a WATCH verdict", async () => {
    callDeepSeekChatJSONMock.mockResolvedValue({
      status: "ok",
      content: JSON.stringify({ results: [{ url: "https://www.example.com/hot-deals/", verdict: "WATCH", confidence: 91, reason: "ok" }] }),
      usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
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
      content: JSON.stringify({ results: [{ url: "https://www.example.com/hot-deals/", verdict: "IGNORE", confidence: 5, reason: "terms page" }] }),
      usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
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
      content: JSON.stringify({ results: [{ url: "https://www.example.com/hot-deals/", verdict: "WATCH", confidence: 250, reason: "ok" }] }),
      usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
      latencyMs: 100,
    });

    const outcome = await createDeepSeekRetailerScout().scout(makeInput(["https://www.example.com/hot-deals/"]));

    expect(outcome.status).toBe("ok");
    if (outcome.status === "ok") {
      expect(outcome.verdicts[0].confidence).toBe(100);
    }
  });

  it("rejects the old bare-array / 'verdicts' shape now that the schema is standardized on 'results'", async () => {
    callDeepSeekChatJSONMock.mockResolvedValue({
      status: "ok",
      content: JSON.stringify({ verdicts: [{ url: "https://www.example.com/hot-deals/", verdict: "WATCH", confidence: 91, reason: "ok" }] }),
      usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
      latencyMs: 100,
    });

    const outcome = await createDeepSeekRetailerScout().scout(makeInput(["https://www.example.com/hot-deals/"]));

    expect(outcome).toEqual({ status: "unavailable", reason: "schema_invalid" });
  });
});

describe("createDeepSeekRetailerScout — invented URL handling (Part H)", () => {
  it("drops a single invented entry among otherwise-valid ones (per-entry silent drop)", async () => {
    callDeepSeekChatJSONMock.mockResolvedValue({
      status: "ok",
      content: JSON.stringify({
        results: [
          { url: "https://www.example.com/hot-deals/", verdict: "WATCH", confidence: 90, reason: "ok" },
          { url: "https://www.example.com/never-supplied/", verdict: "WATCH", confidence: 99, reason: "made up" },
        ],
      }),
      usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
      latencyMs: 100,
    });

    const outcome = await createDeepSeekRetailerScout().scout(makeInput(["https://www.example.com/hot-deals/"]));

    expect(outcome.status).toBe("ok");
    if (outcome.status === "ok") {
      expect(outcome.verdicts).toEqual([{ url: "https://www.example.com/hot-deals/", verdict: "WATCH", confidence: 90, reason: "ok" }]);
    }
  });

  it("fails with invented_url when every entry names a URL never supplied as a candidate", async () => {
    callDeepSeekChatJSONMock.mockResolvedValue({
      status: "ok",
      content: JSON.stringify({
        results: [{ url: "https://www.example.com/never-supplied/", verdict: "WATCH", confidence: 99, reason: "made up" }],
      }),
      usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
      latencyMs: 100,
    });

    const outcome = await createDeepSeekRetailerScout().scout(makeInput(["https://www.example.com/hot-deals/"]));

    expect(outcome).toEqual({ status: "unavailable", reason: "invented_url" });
  });
});

describe("createDeepSeekRetailerScout — degrades gracefully (Part K)", () => {
  it("not_configured passes through", async () => {
    callDeepSeekChatJSONMock.mockResolvedValue({ status: "not_configured", latencyMs: 0 });

    const outcome = await createDeepSeekRetailerScout().scout(makeInput(["https://www.example.com/hot-deals/"]));

    expect(outcome.status).toBe("not_configured");
  });

  it("timeout maps to unavailable with reason 'timeout'", async () => {
    callDeepSeekChatJSONMock.mockResolvedValue({ status: "timeout", reason: "timeout", latencyMs: 20000 });

    const outcome = await createDeepSeekRetailerScout().scout(makeInput(["https://www.example.com/hot-deals/"]));

    expect(outcome).toEqual({ status: "unavailable", reason: "timeout" });
  });

  it("429 maps to unavailable with reason 'http_429'", async () => {
    callDeepSeekChatJSONMock.mockResolvedValue({ status: "rate_limited", reason: "http_429", httpStatus: 429, latencyMs: 100 });

    const outcome = await createDeepSeekRetailerScout().scout(makeInput(["https://www.example.com/hot-deals/"]));

    expect(outcome).toEqual({ status: "unavailable", reason: "http_429" });
  });

  it("malformed JSON content maps to unavailable with reason 'invalid_json', without throwing", async () => {
    callDeepSeekChatJSONMock.mockResolvedValue({
      status: "ok",
      content: "not json {{{",
      usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
      latencyMs: 100,
    });

    const outcome = await createDeepSeekRetailerScout().scout(makeInput(["https://www.example.com/hot-deals/"]));

    expect(outcome).toEqual({ status: "unavailable", reason: "invalid_json" });
  });

  it("empty_content from the client maps to unavailable with reason 'empty_content'", async () => {
    callDeepSeekChatJSONMock.mockResolvedValue({ status: "invalid_response", reason: "empty_content", finishReason: "length", contentLength: 0, latencyMs: 15270 });

    const outcome = await createDeepSeekRetailerScout().scout(makeInput(["https://www.example.com/hot-deals/"]));

    expect(outcome).toEqual({ status: "unavailable", reason: "empty_content" });
  });

  it("missing_choices from the client maps through", async () => {
    callDeepSeekChatJSONMock.mockResolvedValue({ status: "invalid_response", reason: "missing_choices", latencyMs: 100 });

    const outcome = await createDeepSeekRetailerScout().scout(makeInput(["https://www.example.com/hot-deals/"]));

    expect(outcome).toEqual({ status: "unavailable", reason: "missing_choices" });
  });
});

describe("createDeepSeekRetailerScout — usage parsed through", () => {
  it("propagates promptTokens/completionTokens as inputTokens/outputTokens", async () => {
    callDeepSeekChatJSONMock.mockResolvedValue({
      status: "ok",
      content: JSON.stringify({ results: [] }),
      usage: { inputTokens: 123, outputTokens: 45, totalTokens: 168 },
      latencyMs: 250,
    });

    const outcome = await createDeepSeekRetailerScout().scout(makeInput(["https://www.example.com/hot-deals/"]));

    expect(outcome.status).toBe("ok");
    if (outcome.status === "ok") {
      expect(outcome.usage).toEqual({
        aiProvider: "deepseek",
        aiModel: "deepseek-v4-flash",
        aiCalls: 1,
        inputTokens: 123,
        outputTokens: 45,
        latencyMs: 250,
      });
    }
  });
});
