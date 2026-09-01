import { describe, expect, it, vi } from "vitest";

import { publishFailure, publishSuccess, SocialPublisherRegistry, socialPublisherRegistry, type SocialPublisher } from "./publisher";

describe("publisher interface — does not make network calls", () => {
  it("the module-level default registry starts empty — no real publisher is wired up", () => {
    expect(socialPublisherRegistry.has("facebook")).toBe(false);
    expect(socialPublisherRegistry.has("instagram")).toBe(false);
    expect(socialPublisherRegistry.has("tiktok")).toBe(false);
    expect(socialPublisherRegistry.has("telegram")).toBe(false);
    expect(socialPublisherRegistry.has("x")).toBe(false);
  });

  it("register()/get() work against a fake, in-memory publisher — no fetch, no external SDK involved", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const registry = new SocialPublisherRegistry();

    const fake: SocialPublisher = {
      platform: "telegram",
      publish: vi.fn(async (post) => ({
        success: true,
        externalPostId: `fake-${post.id}`,
        externalPostUrl: null,
        retryable: false,
        providerErrorCode: null,
        safeErrorSummary: null,
      })),
    };

    registry.register(fake);

    expect(registry.get("telegram")).toBe(fake);
    expect(registry.get("facebook")).toBeUndefined();

    const result = await registry.get("telegram")?.publish({
      id: "post-1",
      platform: "telegram",
      caption: "test",
      destinationUrl: "https://cheapskit.com/products/test",
      imageUrl: null,
      idempotencyKey: "telegram:post-1:v1",
    });

    expect(result?.externalPostId).toBe("fake-post-1");
    expect(fetchSpy).not.toHaveBeenCalled();

    fetchSpy.mockRestore();
  });
});

describe("publishSuccess", () => {
  it("builds a success PublishResult with every failure field null/false", () => {
    expect(publishSuccess({ externalPostId: "ext-1" })).toEqual({
      success: true,
      externalPostId: "ext-1",
      externalPostUrl: null,
      retryable: false,
      providerErrorCode: null,
      safeErrorSummary: null,
    });
  });

  it("carries externalPostUrl through when given", () => {
    const result = publishSuccess({ externalPostId: "ext-1", externalPostUrl: "https://x.com/foo/status/1" });

    expect(result.externalPostUrl).toBe("https://x.com/foo/status/1");
  });
});

describe("publishFailure", () => {
  it("builds a failure PublishResult with every success field null/false", () => {
    expect(publishFailure({ retryable: true, providerErrorCode: "timeout", safeErrorSummary: "Request timed out." })).toEqual({
      success: false,
      externalPostId: null,
      externalPostUrl: null,
      retryable: true,
      providerErrorCode: "timeout",
      safeErrorSummary: "Request timed out.",
    });
  });

  it("preserves retryable: false for a non-retryable failure", () => {
    const result = publishFailure({ retryable: false, providerErrorCode: "unauthorized", safeErrorSummary: "Not authorized." });

    expect(result.retryable).toBe(false);
  });
});
