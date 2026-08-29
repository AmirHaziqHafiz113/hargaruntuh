import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { socialPublisherRegistry, type SocialPublisher } from "@/social/publisher";

const { isXPublisherConfiguredMock, createXPublisherMock, isThreadsPublisherConfiguredMock, createThreadsPublisherMock } = vi.hoisted(
  () => ({
    isXPublisherConfiguredMock: vi.fn(),
    createXPublisherMock: vi.fn(),
    isThreadsPublisherConfiguredMock: vi.fn(),
    createThreadsPublisherMock: vi.fn(),
  })
);

vi.mock("../providers/x", () => ({
  isXPublisherConfigured: isXPublisherConfiguredMock,
  createXPublisher: createXPublisherMock,
}));

vi.mock("../providers/threads", () => ({
  isThreadsPublisherConfigured: isThreadsPublisherConfiguredMock,
  createThreadsPublisher: createThreadsPublisherMock,
}));

import { getSocialPublisher } from "./registry";

beforeEach(() => {
  isXPublisherConfiguredMock.mockReturnValue(false);
  createXPublisherMock.mockReset();
  isThreadsPublisherConfiguredMock.mockReturnValue(false);
  createThreadsPublisherMock.mockReset();
});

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

describe("getSocialPublisher — chooses the real X publisher when configured", () => {
  it("constructs a real XPublisher via createXPublisher() when isXPublisherConfigured() is true", () => {
    const fakeXPublisher = { platform: "x" as const, publish: vi.fn() };
    isXPublisherConfiguredMock.mockReturnValue(true);
    createXPublisherMock.mockReturnValue(fakeXPublisher);

    const publisher = getSocialPublisher("x");

    expect(createXPublisherMock).toHaveBeenCalledTimes(1);
    expect(publisher).toBe(fakeXPublisher);
  });
});

describe("getSocialPublisher — chooses the real Threads publisher when configured", () => {
  it("constructs a real ThreadsPublisher via createThreadsPublisher() when isThreadsPublisherConfigured() is true", () => {
    const fakeThreadsPublisher = { platform: "threads" as const, publish: vi.fn() };
    isThreadsPublisherConfiguredMock.mockReturnValue(true);
    createThreadsPublisherMock.mockReturnValue(fakeThreadsPublisher);

    const publisher = getSocialPublisher("threads");

    expect(createThreadsPublisherMock).toHaveBeenCalledTimes(1);
    expect(publisher).toBe(fakeThreadsPublisher);
  });
});

describe("getSocialPublisher — falls back to unavailable when not configured", () => {
  it("does not construct a real X publisher when isXPublisherConfigured() is false", () => {
    isXPublisherConfiguredMock.mockReturnValue(false);

    const publisher = getSocialPublisher("x");

    expect(createXPublisherMock).not.toHaveBeenCalled();
    expect(publisher?.platform).toBe("x");
  });

  it("does not construct a real Threads publisher when isThreadsPublisherConfigured() is false", () => {
    isThreadsPublisherConfiguredMock.mockReturnValue(false);

    const publisher = getSocialPublisher("threads");

    expect(createThreadsPublisherMock).not.toHaveBeenCalled();
    expect(publisher?.platform).toBe("threads");
  });
});
