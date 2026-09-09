import { beforeEach, describe, expect, it, vi } from "vitest";

const { createXPostMock, uploadXMediaMock, fetchImageForUploadMock } = vi.hoisted(() => ({
  createXPostMock: vi.fn(),
  uploadXMediaMock: vi.fn(),
  fetchImageForUploadMock: vi.fn(),
}));

vi.mock("./client", () => ({ createXPost: createXPostMock, uploadXMedia: uploadXMediaMock }));
vi.mock("./media", () => ({ fetchImageForUpload: fetchImageForUploadMock }));
// XPublisher's default constructor param imports DurableXAccessTokenProvider
// from ./token-provider, which transitively imports the credential
// repository -> @/lib/supabase-admin — a real module load of that file
// throws at import time without Supabase env vars configured. This test
// file always injects a fake token provider explicitly and never touches
// the real DurableXAccessTokenProvider, so the mock body is never called.
vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: {} }));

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

const IMAGE_URL = "https://cdn.example.com/product.jpg";
const IMAGE_BYTES = new ArrayBuffer(8);

function fakeTokenProvider(token: string | null): XAccessTokenProvider {
  return { getAccessToken: vi.fn().mockResolvedValue(token) };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("XPublisher — no access token available", () => {
  it("returns a non-retryable 'unavailable' failure without calling the client, regardless of WHY the token provider returned null", async () => {
    const tokenProvider = fakeTokenProvider(null);
    const publisher = new XPublisher(tokenProvider);

    const result = await publisher.publish(SAMPLE_POST);

    expect(result).toMatchObject({ success: false, retryable: false, providerErrorCode: "unavailable" });
    expect(createXPostMock).not.toHaveBeenCalled();
    expect(fetchImageForUploadMock).not.toHaveBeenCalled();
  });
});

describe("XPublisher — text-only (no imageUrl — a manual post today; task: 'manual posts may preserve their existing behavior')", () => {
  it("maps a successful client result into PublishResult with externalPostId/externalPostUrl", async () => {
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

  it("E: passes the post's caption and the token to the client, with a null media id — no image fetch/upload is ever attempted", async () => {
    createXPostMock.mockResolvedValue({ ok: true, id: "1" });
    const publisher = new XPublisher(fakeTokenProvider("the-token"));

    await publisher.publish(SAMPLE_POST);

    expect(createXPostMock).toHaveBeenCalledWith("hello world", "the-token", null);
    expect(fetchImageForUploadMock).not.toHaveBeenCalled();
    expect(uploadXMediaMock).not.toHaveBeenCalled();
  });

  it("a manual post with destinationUrl: null still publishes — the caption sent is unchanged", async () => {
    createXPostMock.mockResolvedValue({ ok: true, id: "1" });
    const publisher = new XPublisher(fakeTokenProvider("the-token"));

    const result = await publisher.publish({ ...SAMPLE_POST, caption: "Cheapskit is getting ready.", destinationUrl: null });

    expect(result.success).toBe(true);
    expect(createXPostMock).toHaveBeenCalledWith("Cheapskit is getting ready.", "the-token", null);
    expect(createXPostMock).toHaveBeenCalledTimes(1);
  });
});

describe("XPublisher — failed publish (text-only path)", () => {
  it("maps a retryable client failure into a retryable PublishResult", async () => {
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

describe("XPublisher — image + text together (task: 'X posts must publish the existing Cheapskit product image together with the caption')", () => {
  const IMAGE_POST = { ...SAMPLE_POST, imageUrl: IMAGE_URL };

  function mockFullSuccess() {
    fetchImageForUploadMock.mockResolvedValue({ ok: true, image: { bytes: IMAGE_BYTES, contentType: "image/jpeg" } });
    uploadXMediaMock.mockResolvedValue({ ok: true, id: "media-123" });
    createXPostMock.mockResolvedValue({ ok: true, id: "tweet-1" });
  }

  it("A: the existing product image is downloaded via fetchImageForUpload when imageUrl is present", async () => {
    mockFullSuccess();
    const publisher = new XPublisher(fakeTokenProvider("the-token"));

    await publisher.publish(IMAGE_POST);

    expect(fetchImageForUploadMock).toHaveBeenCalledWith(IMAGE_URL);
    expect(fetchImageForUploadMock).toHaveBeenCalledTimes(1);
  });

  it("B: the downloaded image bytes/content type are uploaded to X, returning a media id", async () => {
    mockFullSuccess();
    const publisher = new XPublisher(fakeTokenProvider("the-token"));

    await publisher.publish(IMAGE_POST);

    expect(uploadXMediaMock).toHaveBeenCalledWith(IMAGE_BYTES, "image/jpeg", "the-token");
  });

  it("C: tweet creation receives the media id returned by the upload step", async () => {
    mockFullSuccess();
    const publisher = new XPublisher(fakeTokenProvider("the-token"));

    await publisher.publish(IMAGE_POST);

    expect(createXPostMock).toHaveBeenCalledWith("hello world", "the-token", "media-123");
  });

  it("D: the caption and destination link embedded in it are preserved unchanged through the media flow", async () => {
    mockFullSuccess();
    const publisher = new XPublisher(fakeTokenProvider("the-token"));

    const captionWithLink = "Great deal! https://cheapskit.com/products/p";

    await publisher.publish({ ...IMAGE_POST, caption: captionWithLink });

    expect(createXPostMock).toHaveBeenCalledWith(captionWithLink, "the-token", "media-123");
  });

  it("reports success with the real tweet id/url once the full image+text flow completes", async () => {
    mockFullSuccess();
    const publisher = new XPublisher(fakeTokenProvider("the-token"));

    const result = await publisher.publish(IMAGE_POST);

    expect(result).toEqual({
      success: true,
      externalPostId: "tweet-1",
      externalPostUrl: "https://x.com/i/web/status/tweet-1",
      retryable: false,
      providerErrorCode: null,
      safeErrorSummary: null,
    });
  });

  it("F: an image fetch failure is a genuine publish failure — never falls back to a text-only tweet", async () => {
    fetchImageForUploadMock.mockResolvedValue({
      ok: false,
      providerErrorCode: "invalid_content",
      retryable: false,
      safeErrorSummary: "Product image has an unsupported content type.",
    });
    const publisher = new XPublisher(fakeTokenProvider("the-token"));

    const result = await publisher.publish(IMAGE_POST);

    expect(result).toMatchObject({ success: false, retryable: false, providerErrorCode: "invalid_content" });
    expect(uploadXMediaMock).not.toHaveBeenCalled();
    expect(createXPostMock).not.toHaveBeenCalled();
  });

  it("F: a retryable image fetch failure (timeout) propagates as a retryable PublishResult", async () => {
    fetchImageForUploadMock.mockResolvedValue({
      ok: false,
      providerErrorCode: "timeout",
      retryable: true,
      safeErrorSummary: "Timed out fetching the product image.",
    });
    const publisher = new XPublisher(fakeTokenProvider("the-token"));

    const result = await publisher.publish(IMAGE_POST);

    expect(result).toMatchObject({ success: false, retryable: true, providerErrorCode: "timeout" });
    expect(createXPostMock).not.toHaveBeenCalled();
  });

  it("G: a media upload failure is a genuine publish failure — never falls back to a text-only tweet", async () => {
    fetchImageForUploadMock.mockResolvedValue({ ok: true, image: { bytes: IMAGE_BYTES, contentType: "image/jpeg" } });
    uploadXMediaMock.mockResolvedValue({
      ok: false,
      providerErrorCode: "server_error",
      retryable: true,
      safeErrorSummary: "X media upload API returned an unexpected response shape.",
    });
    const publisher = new XPublisher(fakeTokenProvider("the-token"));

    const result = await publisher.publish(IMAGE_POST);

    expect(result).toMatchObject({ success: false, retryable: true, providerErrorCode: "server_error" });
    // Never reaches tweet creation — no tweet was ever created, so a later
    // retry of this same post can safely re-attempt the whole flow without
    // any risk of a duplicate tweet.
    expect(createXPostMock).not.toHaveBeenCalled();
  });

  it("a tweet-creation failure AFTER a successful upload is still a genuine failure — the uploaded media is simply abandoned, never reused or retried in isolation", async () => {
    fetchImageForUploadMock.mockResolvedValue({ ok: true, image: { bytes: IMAGE_BYTES, contentType: "image/jpeg" } });
    uploadXMediaMock.mockResolvedValue({ ok: true, id: "media-123" });
    createXPostMock.mockResolvedValue({
      ok: false,
      providerErrorCode: "invalid_content",
      retryable: false,
      safeErrorSummary: "bad content",
    });
    const publisher = new XPublisher(fakeTokenProvider("the-token"));

    const result = await publisher.publish(IMAGE_POST);

    expect(result).toMatchObject({ success: false, retryable: false, providerErrorCode: "invalid_content" });
  });
});

describe("XPublisher — platform identity", () => {
  it("reports platform: 'x'", () => {
    expect(new XPublisher(fakeTokenProvider(null)).platform).toBe("x");
  });
});
