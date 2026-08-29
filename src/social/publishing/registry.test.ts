import { afterEach, describe, expect, it } from "vitest";

import { socialPublisherRegistry, type SocialPublisher } from "@/social/publisher";

import { getSocialPublisher } from "./registry";

afterEach(() => {
  // socialPublisherRegistry is a shared module-level singleton — undo any
  // test registration so later tests (and other test files importing the
  // same module) see it in its default, empty state.
  for (const platform of ["x", "threads", "facebook", "instagram", "tiktok", "telegram"] as const) {
    socialPublisherRegistry.unregister(platform);
  }
});

describe("getSocialPublisher — default unavailable fallback (x, threads)", () => {
  it("returns an unavailable publisher for 'x' when nothing is registered", async () => {
    const publisher = getSocialPublisher("x");

    expect(publisher).toBeDefined();
    expect(publisher?.platform).toBe("x");

    const result = await publisher?.publish({
      id: "p1",
      platform: "x",
      caption: "c",
      destinationUrl: "https://cheapskit.com/products/p",
      imageUrl: null,
      idempotencyKey: "x:p1:v1",
    });

    expect(result?.success).toBe(false);
    expect(result?.providerErrorCode).toBe("unavailable");
  });

  it("returns an unavailable publisher for 'threads' when nothing is registered", () => {
    const publisher = getSocialPublisher("threads");

    expect(publisher).toBeDefined();
    expect(publisher?.platform).toBe("threads");
  });
});

describe("getSocialPublisher — platforms with no fallback", () => {
  it.each(["facebook", "instagram", "tiktok", "telegram"] as const)(
    "returns undefined for %s when nothing is registered — no pretend configuration",
    (platform) => {
      expect(getSocialPublisher(platform)).toBeUndefined();
    }
  );
});

describe("getSocialPublisher — a real registered publisher takes priority over the fallback", () => {
  it("returns the registered publisher for 'x' instead of the unavailable fallback", () => {
    const fake: SocialPublisher = {
      platform: "x",
      publish: async () => ({
        success: true,
        externalPostId: "real-1",
        externalPostUrl: null,
        retryable: false,
        providerErrorCode: null,
        safeErrorSummary: null,
      }),
    };

    socialPublisherRegistry.register(fake);

    expect(getSocialPublisher("x")).toBe(fake);
  });
});
