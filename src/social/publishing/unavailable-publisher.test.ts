import { describe, expect, it, vi } from "vitest";

import { createUnavailablePublisher } from "./unavailable-publisher";

const SAMPLE_INPUT = {
  id: "post-1",
  platform: "x" as const,
  caption: "test",
  destinationUrl: "https://cheapskit.com/products/test",
  imageUrl: null,
  idempotencyKey: "x:post-1:v1",
};

describe("createUnavailablePublisher — makes zero network calls", () => {
  it("never calls global fetch", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(() => {
      throw new Error("fetch must not be called by the unavailable publisher");
    });

    const publisher = createUnavailablePublisher("x");

    await publisher.publish(SAMPLE_INPUT);

    expect(fetchSpy).not.toHaveBeenCalled();

    fetchSpy.mockRestore();
  });
});

describe("createUnavailablePublisher — never silently succeeds", () => {
  it("always returns success: false", async () => {
    const publisher = createUnavailablePublisher("threads");

    const result = await publisher.publish({ ...SAMPLE_INPUT, platform: "threads" });

    expect(result.success).toBe(false);
    expect(result.externalPostId).toBeNull();
    expect(result.externalPostUrl).toBeNull();
  });

  it("is non-retryable — retrying against a never-configured provider cannot succeed on its own", async () => {
    const publisher = createUnavailablePublisher("x");

    const result = await publisher.publish(SAMPLE_INPUT);

    expect(result.retryable).toBe(false);
  });

  it("reports providerErrorCode: 'unavailable' and a safe, non-empty summary naming the platform", async () => {
    const publisher = createUnavailablePublisher("x");

    const result = await publisher.publish(SAMPLE_INPUT);

    expect(result.providerErrorCode).toBe("unavailable");
    expect(result.safeErrorSummary).toContain("x");
    expect(result.safeErrorSummary?.length).toBeGreaterThan(0);
  });

  it("reports the correct platform in its own .platform property regardless of which platform it was constructed for", () => {
    expect(createUnavailablePublisher("x").platform).toBe("x");
    expect(createUnavailablePublisher("threads").platform).toBe("threads");
  });
});
