import { describe, expect, it, vi } from "vitest";

import { SocialPublisherRegistry, socialPublisherRegistry, type SocialPublisher } from "./publisher";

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
        externalPostId: `fake-${post.id}`,
        publishedAt: new Date().toISOString(),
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
    });

    expect(result?.externalPostId).toBe("fake-post-1");
    expect(fetchSpy).not.toHaveBeenCalled();

    fetchSpy.mockRestore();
  });
});
