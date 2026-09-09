import { afterEach, describe, expect, it, vi } from "vitest";

import { fetchImageForUpload, MAX_IMAGE_BYTES } from "./media";

const IMAGE_URL = "https://cdn.example.com/product.jpg";

function imageResponse(status: number, body: Uint8Array | string, contentType: string, extraHeaders: Record<string, string> = {}): Response {
  return new Response(body as BodyInit, { status, headers: { "Content-Type": contentType, ...extraHeaders } });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("fetchImageForUpload — A: successful download", () => {
  it("returns the bytes and content type of a valid image", async () => {
    const bytes = new Uint8Array([1, 2, 3, 4]);
    vi.spyOn(globalThis, "fetch").mockResolvedValue(imageResponse(200, bytes, "image/jpeg"));

    const result = await fetchImageForUpload(IMAGE_URL);

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(new Uint8Array(result.image.bytes)).toEqual(bytes);
      expect(result.image.contentType).toBe("image/jpeg");
    }
  });

  it("requests the exact stored image URL with a plain GET", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(imageResponse(200, new Uint8Array([1]), "image/png"));

    await fetchImageForUpload(IMAGE_URL);

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0];

    expect(url).toBe(IMAGE_URL);
    expect(init?.method).toBe("GET");
  });

  it("accepts every documented supported content type", async () => {
    for (const contentType of ["image/jpeg", "image/png", "image/gif", "image/webp"]) {
      vi.spyOn(globalThis, "fetch").mockResolvedValue(imageResponse(200, new Uint8Array([1]), contentType));

      const result = await fetchImageForUpload(IMAGE_URL);

      expect(result.ok).toBe(true);
      vi.restoreAllMocks();
    }
  });

  it("tolerates a content-type header with a charset/parameter suffix", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(imageResponse(200, new Uint8Array([1]), "image/jpeg; charset=binary"));

    const result = await fetchImageForUpload(IMAGE_URL);

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.image.contentType).toBe("image/jpeg");
    }
  });
});

describe("fetchImageForUpload — unsupported content type", () => {
  it("rejects a non-image content type as invalid_content, non-retryable", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(imageResponse(200, "<html></html>", "text/html"));

    const result = await fetchImageForUpload(IMAGE_URL);

    expect(result).toMatchObject({ ok: false, providerErrorCode: "invalid_content", retryable: false });
  });

  it("rejects a response with no content-type header at all", async () => {
    const response = new Response(new Uint8Array([1]), { status: 200 });

    vi.spyOn(globalThis, "fetch").mockResolvedValue(response);

    const result = await fetchImageForUpload(IMAGE_URL);

    expect(result).toMatchObject({ ok: false, providerErrorCode: "invalid_content", retryable: false });
  });
});

describe("fetchImageForUpload — size bound", () => {
  it("rejects via the content-length header BEFORE buffering the body, when it exceeds MAX_IMAGE_BYTES", async () => {
    const response = new Response(new Uint8Array([1, 2, 3]), {
      status: 200,
      headers: { "Content-Type": "image/jpeg", "Content-Length": String(MAX_IMAGE_BYTES + 1) },
    });
    const arrayBufferSpy = vi.spyOn(response, "arrayBuffer");

    vi.spyOn(globalThis, "fetch").mockResolvedValue(response);

    const result = await fetchImageForUpload(IMAGE_URL);

    expect(result).toMatchObject({ ok: false, providerErrorCode: "invalid_content", retryable: false });
    expect(arrayBufferSpy).not.toHaveBeenCalled();
  });

  it("also rejects based on the ACTUAL buffered size when content-length is absent or understated", async () => {
    const oversized = new Uint8Array(MAX_IMAGE_BYTES + 1);
    const response = new Response(oversized, { status: 200, headers: { "Content-Type": "image/jpeg" } });

    vi.spyOn(globalThis, "fetch").mockResolvedValue(response);

    const result = await fetchImageForUpload(IMAGE_URL);

    expect(result).toMatchObject({ ok: false, providerErrorCode: "invalid_content", retryable: false });
  });

  it("accepts an image exactly at the size boundary", async () => {
    const atLimit = new Uint8Array(MAX_IMAGE_BYTES);
    vi.spyOn(globalThis, "fetch").mockResolvedValue(imageResponse(200, atLimit, "image/jpeg"));

    const result = await fetchImageForUpload(IMAGE_URL);

    expect(result.ok).toBe(true);
  });
});

describe("fetchImageForUpload — empty body", () => {
  it("rejects a genuinely empty response body", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(imageResponse(200, new Uint8Array([]), "image/jpeg"));

    const result = await fetchImageForUpload(IMAGE_URL);

    expect(result).toMatchObject({ ok: false, providerErrorCode: "invalid_content", retryable: false });
  });
});

describe("fetchImageForUpload — HTTP failure classification", () => {
  it("F: a 404 (image URL is gone) is non-retryable — retrying without fixing the product image would never succeed", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("not found", { status: 404 }));

    const result = await fetchImageForUpload(IMAGE_URL);

    expect(result).toMatchObject({ ok: false, providerErrorCode: "invalid_content", retryable: false });
  });

  it("F: a 500 from wherever the image is hosted is retryable — a genuinely transient condition", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("server error", { status: 500 }));

    const result = await fetchImageForUpload(IMAGE_URL);

    expect(result).toMatchObject({ ok: false, providerErrorCode: "server_error", retryable: true });
  });
});

describe("fetchImageForUpload — network failure and timeout", () => {
  it("F: classifies a network failure as network_error, retryable", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("Failed to fetch"));

    const result = await fetchImageForUpload(IMAGE_URL);

    expect(result).toMatchObject({ ok: false, providerErrorCode: "network_error", retryable: true });
  });

  it("F: classifies an AbortError (timeout) as timeout, retryable", async () => {
    const abortError = new Error("The operation was aborted");
    abortError.name = "AbortError";
    vi.spyOn(globalThis, "fetch").mockRejectedValue(abortError);

    const result = await fetchImageForUpload(IMAGE_URL);

    expect(result).toMatchObject({ ok: false, providerErrorCode: "timeout", retryable: true });
  });
});

describe("fetchImageForUpload — J: no image-generation/processing call of any kind", () => {
  it("only ever calls global fetch once — a plain download, never a generation/processing API", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(imageResponse(200, new Uint8Array([1]), "image/jpeg"));

    await fetchImageForUpload(IMAGE_URL);

    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });
});
