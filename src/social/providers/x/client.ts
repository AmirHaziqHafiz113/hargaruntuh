/**
 * Focused HTTP client for X's tweet-creation and media-upload endpoints —
 * the ONE place X's exact endpoints/versions live (task's own "isolate any
 * provider-version assumptions in one place" instruction). Nothing above
 * this file (publisher.ts) knows the URLs, the request shapes, or how X's
 * error responses look.
 *
 * -----------------------------------------------------------------------------
 * Requirements this satisfies (task section 5)
 * -----------------------------------------------------------------------------
 *   - configurable/request-isolated: every call takes its own token/text/
 *     timeout — no shared mutable state between calls.
 *   - timeout: via fetchWithTimeout (src/social/providers/shared/).
 *   - Authorization header server-side only: this file has `import
 *     "server-only"`; the token is a function PARAMETER, never read from a
 *     module-level constant or anything that could be serialized to a
 *     client component.
 *   - no token logging: the token variable is never passed to
 *     console.error/console.log anywhere in this file.
 *   - no raw provider response persisted: both client functions return
 *     only their own narrow XClientResult shape — the full parsed body
 *     never leaves this file.
 *   - bounded response parsing / safe malformed-response handling: via
 *     parseJsonSafely (never throws) + a shape guard per success body (a
 *     response that parses as JSON but isn't shaped like the documented
 *     success body is treated as malformed, not trusted).
 *
 * -----------------------------------------------------------------------------
 * Media upload (Social Publishing Queue — "X posts must publish the
 * existing Cheapskit product image together with the caption")
 * -----------------------------------------------------------------------------
 * `POST https://api.x.com/2/media/upload` — X's media-upload endpoint that
 * accepts the SAME OAuth 2.0 user-context Bearer token this file's tweet
 * creation already uses (reusing the existing authentication/credential
 * model verbatim, per this task's own instruction — never a second, older
 * OAuth 1.0a-signed media endpoint, which this codebase's token provider
 * has no way to authenticate against at all). A single, non-chunked,
 * `multipart/form-data` upload — this task's own size bound
 * (MAX_IMAGE_BYTES, ../x/media.ts) keeps every upload well inside the
 * simple-upload path; chunked (INIT/APPEND/FINALIZE) upload is not
 * implemented, matching this task's narrow scope. Returns the response's
 * `data.id` as the media id to reference from createXPost's own
 * `media.media_ids`.
 */

import "server-only";

import { fetchWithTimeout, parseJsonSafely } from "../shared/fetch-with-timeout";
import { mapXHttpErrorToPublishFailure, type XErrorMappingResult } from "./error-mapping";

const X_CREATE_POST_URL = "https://api.x.com/2/tweets";
const X_MEDIA_UPLOAD_URL = "https://api.x.com/2/media/upload";

/** X's own documented typical response time is well under this; generous enough that a slow-but-healthy call still succeeds, short enough a hung request never blocks the outbox's own per-tick time budget. */
const X_REQUEST_TIMEOUT_MS = 10_000;

/** Larger than X_REQUEST_TIMEOUT_MS — an image upload genuinely takes longer than a small JSON tweet-creation call. */
const X_MEDIA_UPLOAD_TIMEOUT_MS = 20_000;

export type XClientResult = { ok: true; id: string } | ({ ok: false } & XErrorMappingResult);

interface XIdResponseBody {
  data: { id: string };
}

function isXIdResponseBody(value: unknown): value is XIdResponseBody {
  if (typeof value !== "object" || value === null) {
    return false;
  }

  const data = (value as { data?: unknown }).data;

  return typeof data === "object" && data !== null && typeof (data as { id?: unknown }).id === "string";
}

/**
 * `text` must already be fully formatted/length-bounded by the caller
 * (src/social/caption.ts already produces an X-length-safe caption before
 * this is ever called — this client does not re-validate or truncate it).
 *
 * `mediaId` is optional — when supplied (the id returned by uploadXMedia
 * below), the tweet is created with `media.media_ids: [mediaId]` attached,
 * exactly the request shape X's own `/2/tweets` endpoint documents for a
 * pre-uploaded single image. Omitted (the default), this is byte-for-byte
 * the original text-only request — every existing caller/test that never
 * passes a third argument is unaffected.
 */
export async function createXPost(text: string, accessToken: string, mediaId: string | null = null): Promise<XClientResult> {
  const body: { text: string; media?: { media_ids: string[] } } = { text };

  if (mediaId) {
    body.media = { media_ids: [mediaId] };
  }

  const result = await fetchWithTimeout(
    X_CREATE_POST_URL,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    },
    X_REQUEST_TIMEOUT_MS
  );

  if (result.kind === "timeout") {
    return { ok: false, providerErrorCode: "timeout", retryable: true, safeErrorSummary: "X API request timed out." };
  }

  if (result.kind === "network_error") {
    return { ok: false, providerErrorCode: "network_error", retryable: true, safeErrorSummary: "X API request failed (network error)." };
  }

  const { response } = result;
  const responseBody = await parseJsonSafely(response);

  if (response.ok) {
    if (isXIdResponseBody(responseBody)) {
      return { ok: true, id: responseBody.data.id };
    }

    // 2xx but not shaped like the documented success body — never trust
    // it enough to invent an id. Treated as a retryable server-side
    // anomaly, not a content problem on Cheapskit's side.
    console.error("[x-publisher] unexpected 2xx response shape from X API (tweet creation)");

    return {
      ok: false,
      providerErrorCode: "server_error",
      retryable: true,
      safeErrorSummary: "X API returned an unexpected response shape.",
    };
  }

  return { ok: false, ...mapXHttpErrorToPublishFailure(response.status, responseBody) };
}

/**
 * Uploads ALREADY-FETCHED, already-validated image bytes (see
 * ../x/media.ts's fetchImageForUpload — content type and MAX_IMAGE_BYTES
 * are enforced there, before this function is ever called) and returns the
 * resulting media id. Never fetches, generates, or transforms the image
 * itself — a pure upload step.
 *
 * `multipart/form-data`, built via the platform `FormData`/`Blob` globals —
 * deliberately NOT a manually-set `Content-Type` header: `fetch` derives
 * the correct `multipart/form-data; boundary=...` value itself from the
 * `FormData` body, which a hand-set header would break.
 */
export async function uploadXMedia(bytes: ArrayBuffer, contentType: string, accessToken: string): Promise<XClientResult> {
  const formData = new FormData();

  formData.append("media", new Blob([bytes], { type: contentType }));

  const result = await fetchWithTimeout(
    X_MEDIA_UPLOAD_URL,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}` },
      body: formData,
    },
    X_MEDIA_UPLOAD_TIMEOUT_MS
  );

  if (result.kind === "timeout") {
    return { ok: false, providerErrorCode: "timeout", retryable: true, safeErrorSummary: "X media upload request timed out." };
  }

  if (result.kind === "network_error") {
    return { ok: false, providerErrorCode: "network_error", retryable: true, safeErrorSummary: "X media upload request failed (network error)." };
  }

  const { response } = result;
  const responseBody = await parseJsonSafely(response);

  if (response.ok) {
    if (isXIdResponseBody(responseBody)) {
      return { ok: true, id: responseBody.data.id };
    }

    console.error("[x-publisher] unexpected 2xx response shape from X API (media upload)");

    return {
      ok: false,
      providerErrorCode: "server_error",
      retryable: true,
      safeErrorSummary: "X media upload API returned an unexpected response shape.",
    };
  }

  return { ok: false, ...mapXHttpErrorToPublishFailure(response.status, responseBody) };
}
