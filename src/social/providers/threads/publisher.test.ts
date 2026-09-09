import { beforeEach, describe, expect, it, vi } from "vitest";

const { publishThreadsPostMock, isThreadsPublisherConfiguredMock, getThreadsUserIdMock } = vi.hoisted(() => ({
  publishThreadsPostMock: vi.fn(),
  isThreadsPublisherConfiguredMock: vi.fn(),
  getThreadsUserIdMock: vi.fn(),
}));

vi.mock("./client", () => ({ publishThreadsPost: publishThreadsPostMock }));
vi.mock("./config", () => ({
  isThreadsPublisherConfigured: isThreadsPublisherConfiguredMock,
  getThreadsUserId: getThreadsUserIdMock,
}));

import { ThreadsPublisher } from "./publisher";
import type { ThreadsAccessTokenProvider } from "./token-provider";

const SAMPLE_POST = {
  id: "post-1",
  platform: "threads" as const,
  caption: "hello world",
  destinationUrl: "https://cheapskit.com/products/p",
  imageUrl: null,
  idempotencyKey: "threads:post-1:v1",
};

function fakeTokenProvider(token: string | null): ThreadsAccessTokenProvider {
  return { getAccessToken: vi.fn().mockResolvedValue(token) };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("ThreadsPublisher — unavailable when unconfigured", () => {
  it("returns a non-retryable 'unavailable' failure without calling the client or the token provider", async () => {
    isThreadsPublisherConfiguredMock.mockReturnValue(false);
    const tokenProvider = fakeTokenProvider("token");
    const publisher = new ThreadsPublisher(tokenProvider);

    const result = await publisher.publish(SAMPLE_POST);

    expect(result).toMatchObject({ success: false, retryable: false, providerErrorCode: "unavailable" });
    expect(tokenProvider.getAccessToken).not.toHaveBeenCalled();
    expect(publishThreadsPostMock).not.toHaveBeenCalled();
  });
});

describe("ThreadsPublisher — configured but no user id available", () => {
  it("returns a non-retryable 'unavailable' failure without calling the client", async () => {
    isThreadsPublisherConfiguredMock.mockReturnValue(true);
    getThreadsUserIdMock.mockReturnValue(null);
    const publisher = new ThreadsPublisher(fakeTokenProvider("token"));

    const result = await publisher.publish(SAMPLE_POST);

    expect(result).toMatchObject({ success: false, retryable: false, providerErrorCode: "unavailable" });
    expect(publishThreadsPostMock).not.toHaveBeenCalled();
  });
});

describe("ThreadsPublisher — configured but no token available", () => {
  it("returns a non-retryable 'unavailable' failure without calling the client", async () => {
    isThreadsPublisherConfiguredMock.mockReturnValue(true);
    getThreadsUserIdMock.mockReturnValue("17841400000000000");
    const publisher = new ThreadsPublisher(fakeTokenProvider(null));

    const result = await publisher.publish(SAMPLE_POST);

    expect(result).toMatchObject({ success: false, retryable: false, providerErrorCode: "unavailable" });
    expect(publishThreadsPostMock).not.toHaveBeenCalled();
  });
});

describe("ThreadsPublisher — successful publish", () => {
  it("maps a successful client result into PublishResult with externalPostId set and externalPostUrl always null", async () => {
    isThreadsPublisherConfiguredMock.mockReturnValue(true);
    getThreadsUserIdMock.mockReturnValue("17841400000000000");
    publishThreadsPostMock.mockResolvedValue({ ok: true, id: "published-1" });
    const publisher = new ThreadsPublisher(fakeTokenProvider("token"));

    const result = await publisher.publish(SAMPLE_POST);

    expect(result).toEqual({
      success: true,
      externalPostId: "published-1",
      externalPostUrl: null,
      retryable: false,
      providerErrorCode: null,
      safeErrorSummary: null,
    });
  });

  it("passes the user id, token, caption, and image URL to the client", async () => {
    isThreadsPublisherConfiguredMock.mockReturnValue(true);
    getThreadsUserIdMock.mockReturnValue("17841400000000000");
    publishThreadsPostMock.mockResolvedValue({ ok: true, id: "1" });
    const publisher = new ThreadsPublisher(fakeTokenProvider("the-token"));

    await publisher.publish(SAMPLE_POST);

    expect(publishThreadsPostMock).toHaveBeenCalledWith("17841400000000000", "the-token", "hello world", null);
  });

  it("H: forwards a non-null image URL through to the client alongside the caption — the payload is media-ready", async () => {
    isThreadsPublisherConfiguredMock.mockReturnValue(true);
    getThreadsUserIdMock.mockReturnValue("17841400000000000");
    publishThreadsPostMock.mockResolvedValue({ ok: true, id: "1" });
    const publisher = new ThreadsPublisher(fakeTokenProvider("the-token"));

    await publisher.publish({ ...SAMPLE_POST, imageUrl: "https://cdn.example.com/product.jpg" });

    expect(publishThreadsPostMock).toHaveBeenCalledWith(
      "17841400000000000",
      "the-token",
      "hello world",
      "https://cdn.example.com/product.jpg"
    );
  });

  it("a manual post with destinationUrl: null still publishes — the caption sent is unchanged", async () => {
    isThreadsPublisherConfiguredMock.mockReturnValue(true);
    getThreadsUserIdMock.mockReturnValue("17841400000000000");
    publishThreadsPostMock.mockResolvedValue({ ok: true, id: "1" });
    const publisher = new ThreadsPublisher(fakeTokenProvider("the-token"));

    const result = await publisher.publish({ ...SAMPLE_POST, caption: "Cheapskit is getting ready.", destinationUrl: null });

    expect(result.success).toBe(true);
    expect(publishThreadsPostMock).toHaveBeenCalledWith("17841400000000000", "the-token", "Cheapskit is getting ready.", null);
    expect(publishThreadsPostMock).toHaveBeenCalledTimes(1);
  });
});

describe("ThreadsPublisher — failed publish", () => {
  it("maps a retryable client failure into a retryable PublishResult", async () => {
    isThreadsPublisherConfiguredMock.mockReturnValue(true);
    getThreadsUserIdMock.mockReturnValue("17841400000000000");
    publishThreadsPostMock.mockResolvedValue({
      ok: false,
      providerErrorCode: "rate_limited",
      retryable: true,
      safeErrorSummary: "rate limited",
    });
    const publisher = new ThreadsPublisher(fakeTokenProvider("token"));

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

  it("maps a non-retryable client failure into a non-retryable PublishResult and never falsely marks published", async () => {
    isThreadsPublisherConfiguredMock.mockReturnValue(true);
    getThreadsUserIdMock.mockReturnValue("17841400000000000");
    publishThreadsPostMock.mockResolvedValue({
      ok: false,
      providerErrorCode: "invalid_content",
      retryable: false,
      safeErrorSummary: "bad content",
    });
    const publisher = new ThreadsPublisher(fakeTokenProvider("token"));

    const result = await publisher.publish(SAMPLE_POST);

    expect(result.success).toBe(false);
    expect(result.retryable).toBe(false);
  });
});

describe("ThreadsPublisher — platform identity", () => {
  it("reports platform: 'threads'", () => {
    expect(new ThreadsPublisher(fakeTokenProvider(null)).platform).toBe("threads");
  });
});
