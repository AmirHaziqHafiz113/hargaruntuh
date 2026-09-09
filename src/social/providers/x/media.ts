/**
 * Fetches Cheapskit's OWN already-stored product image (src/social/media.ts's
 * resolveSocialImageCandidates, saved as social_posts.image_url) so it can
 * be uploaded to X's media endpoint — X's media-upload API needs the
 * actual image BYTES, unlike Threads' `image_url` parameter (see
 * ../threads/client.ts), which is why this fetch-and-buffer step exists
 * only on the X side.
 *
 * Never generates, crops, edits, or re-hosts an image — this is a plain
 * GET of a URL Cheapskit already has, immediately followed by validation.
 * No DeepSeek, no Tavily, no image-generation/processing library.
 */

import type { PublishErrorCode } from "@/social/publisher";

import { fetchWithTimeout, truncateForSummary } from "../shared/fetch-with-timeout";

/** X's documented size limit for a simple (non-chunked) image upload. */
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

const IMAGE_FETCH_TIMEOUT_MS = 10_000;

/** X's documented supported image formats for a simple upload. */
const SUPPORTED_IMAGE_CONTENT_TYPES = new Set(["image/jpeg", "image/png", "image/gif", "image/webp"]);

export interface FetchedImage {
  bytes: ArrayBuffer;
  contentType: string;
}

export type FetchImageResult =
  | { ok: true; image: FetchedImage }
  | { ok: false; providerErrorCode: PublishErrorCode; retryable: boolean; safeErrorSummary: string };

/**
 * GET `imageUrl`, then: confirm a successful response, confirm the
 * content-type is one X actually accepts, and enforce MAX_IMAGE_BYTES
 * BEFORE buffering the body into memory where a `content-length` header is
 * present (a cheap, fast rejection), and again on the actual buffered size
 * afterward (defends against a missing/wrong content-length header — never
 * trusts it alone).
 *
 * Failure classification: a transient condition (timeout, network error, a
 * 5xx from wherever the image is hosted) is `retryable: true` — the SAME
 * image URL is worth trying again later via the existing outbox retry
 * policy (src/social/publishing/retry-policy.ts, untouched). A structural
 * problem with the image itself (wrong content type, too large, empty, a
 * 4xx meaning the URL is simply gone) is `retryable: false` — retrying
 * without the underlying product image being fixed would never succeed.
 */
export async function fetchImageForUpload(imageUrl: string): Promise<FetchImageResult> {
  const result = await fetchWithTimeout(imageUrl, { method: "GET" }, IMAGE_FETCH_TIMEOUT_MS);

  if (result.kind === "timeout") {
    return { ok: false, providerErrorCode: "timeout", retryable: true, safeErrorSummary: "Timed out fetching the product image." };
  }

  if (result.kind === "network_error") {
    return { ok: false, providerErrorCode: "network_error", retryable: true, safeErrorSummary: "Network error fetching the product image." };
  }

  const { response } = result;

  if (!response.ok) {
    const retryable = response.status >= 500;

    return {
      ok: false,
      providerErrorCode: retryable ? "server_error" : "invalid_content",
      retryable,
      safeErrorSummary: truncateForSummary(`Product image fetch failed (HTTP ${response.status}).`),
    };
  }

  const rawContentType = response.headers.get("content-type");
  const contentType = rawContentType ? rawContentType.split(";")[0].trim().toLowerCase() : "";

  if (!SUPPORTED_IMAGE_CONTENT_TYPES.has(contentType)) {
    return {
      ok: false,
      providerErrorCode: "invalid_content",
      retryable: false,
      safeErrorSummary: truncateForSummary(`Product image has an unsupported content type (${contentType || "unknown"}).`),
    };
  }

  const contentLengthHeader = response.headers.get("content-length");

  if (contentLengthHeader !== null && Number(contentLengthHeader) > MAX_IMAGE_BYTES) {
    return { ok: false, providerErrorCode: "invalid_content", retryable: false, safeErrorSummary: "Product image exceeds the maximum upload size." };
  }

  let bytes: ArrayBuffer;

  try {
    bytes = await response.arrayBuffer();
  } catch {
    return { ok: false, providerErrorCode: "network_error", retryable: true, safeErrorSummary: "Failed to read the product image response." };
  }

  if (bytes.byteLength === 0) {
    return { ok: false, providerErrorCode: "invalid_content", retryable: false, safeErrorSummary: "Product image response was empty." };
  }

  if (bytes.byteLength > MAX_IMAGE_BYTES) {
    return { ok: false, providerErrorCode: "invalid_content", retryable: false, safeErrorSummary: "Product image exceeds the maximum upload size." };
  }

  return { ok: true, image: { bytes, contentType } };
}
