import { beforeEach, describe, expect, it, vi } from "vitest";

const { createXPostMock, isXPublisherConfiguredMock } = vi.hoisted(() => ({
  createXPostMock: vi.fn(),
  isXPublisherConfiguredMock: vi.fn(),
}));

vi.mock("./client", () => ({ createXPost: createXPostMock }));
vi.mock("./config", () => ({ isXPublisherConfigured: isXPublisherConfiguredMock }));

import { XPublisher } from "./publisher";
import type { XAccessTokenProvider } from "./token-provider";

const SAMPLE_POST = {
  id: "post-1",
  platform: "x" as const,
  caption: "hello world",
  destinationUrl: "https://cheapskit.com/products/p",
  imageUrl: null,
  idempotencyKey: "x:post-1:v1",
};

function fakeTokenProvider(token: string | null): XAccessTokenProvider {
  return { getAccessToken: vi.fn().mockResolvedValue(token) };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("XPublisher — unavailable when unconfigured", () => {
  it("returns a non-retryable 'unavailable' failure without calling the client or the token provider", async () => {
    isXPublisherConfiguredMock.mockReturnValue(false);
    const tokenProvider = fakeTokenProvider("token");
    const publisher = new XPublisher(tokenProvider);

    const result = await publisher.publish(SAMPLE_POST);

    expect(result).toMatchObject({ success: false, retryable: false, providerErrorCode: "unavailable" });
    expect(tokenProvider.getAccessToken).not.toHaveBeenCalled();
    expect(createXPostMock).not.toHaveBeenCalled();
  });
});

describe("XPublisher — configured but no token available", () => {
  it("returns a non-retryable 'unavailable' failure without calling the client", async () => {
    isXPublisherConfiguredMock.mockReturnValue(true);
    const publisher = new XPublisher(fakeTokenProvider(null));

    const result = await publisher.publish(SAMPLE_POST);

    expect(result).toMatchObject({ success: false, retryable: false, providerErrorCode: "unavailable" });
    expect(createXPostMock).not.toHaveBeenCalled();
  });
});

describe("XPublisher — successful publish", () => {
  it("maps a successful client result into PublishResult with externalPostId/externalPostUrl", async () => {
    isXPublisherConfiguredMock.mockReturnValue(true);
    createXPostMock.mockResolvedValue({ ok: true, id: "1234567890" });
    const publisher = new XPublisher(fakeTokenProvider("token"));

    const result = await publisher.publish(SAMPLE_POST);

    expect(result).toEqual({
      success: true,
      externalPostId: "1234567890",
      externalPostUrl: "https://x.com/i/web/status/1234567890",
      retryable: false,
      providerErrorCode: null,
      safeErrorSummary: null,
    });
  });

  it("passes the post's caption and the token to the client", async () => {
    isXPublisherConfiguredMock.mockReturnValue(true);
    createXPostMock.mockResolvedValue({ ok: true, id: "1" });
    const publisher = new XPublisher(fakeTokenProvider("the-token"));

    await publisher.publish(SAMPLE_POST);

    expect(createXPostMock).toHaveBeenCalledWith("hello world", "the-token");
  });
});

describe("XPublisher — failed publish", () => {
  it("maps a retryable client failure into a retryable PublishResult", async () => {
    isXPublisherConfiguredMock.mockReturnValue(true);
    createXPostMock.mockResolvedValue({
      ok: false,
      providerErrorCode: "rate_limited",
      retryable: true,
      safeErrorSummary: "rate limited",
    });
    const publisher = new XPublisher(fakeTokenProvider("token"));

    const result = await publisher.publish(SAMPLE_POST);

    expect(result).toEqual({
      success: false,
      externalPostId: null,
      externalPostUrl: null,
      retryable: true,
      providerErrorCode: "rate_limited",
      safeErrorSummary: "rate limited",
    });
  });

  it("maps a non-retryable client failure into a non-retryable PublishResult", async () => {
    isXPublisherConfiguredMock.mockReturnValue(true);
    createXPostMock.mockResolvedValue({
      ok: false,
      providerErrorCode: "invalid_content",
      retryable: false,
      safeErrorSummary: "bad content",
    });
    const publisher = new XPublisher(fakeTokenProvider("token"));

    const result = await publisher.publish(SAMPLE_POST);

    expect(result.success).toBe(false);
    expect(result.retryable).toBe(false);
  });
});

describe("XPublisher — platform identity", () => {
  it("reports platform: 'x'", () => {
    expect(new XPublisher(fakeTokenProvider(null)).platform).toBe("x");
  });
});
