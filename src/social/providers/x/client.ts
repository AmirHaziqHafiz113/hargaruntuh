/**
 * Focused HTTP client for POST https://api.x.com/2/tweets — the ONE place
 * X's exact endpoint/host/version lives (task's own "isolate any
 * provider-version assumptions in one place" instruction). Nothing above
 * this file (publisher.ts) knows the URL, the request shape, or how X's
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
 *   - Content-Type application/json: set explicitly below.
 *   - no token logging: the token variable is never passed to
 *     console.error/console.log anywhere in this file.
 *   - no raw provider response persisted: createXPost() returns only the
 *     narrow XClientResult shape below — the full parsed body never
 *     leaves this function.
 *   - bounded response parsing / safe malformed-response handling: via
 *     parseJsonSafely (never throws) + isCreatePostSuccessBody's own
 *     shape guard (a response that parses as JSON but isn't shaped like
 *     the documented success body is treated as malformed, not trusted).
 */

import "server-only";

import { fetchWithTimeout, parseJsonSafely } from "../shared/fetch-with-timeout";
import { mapXHttpErrorToPublishFailure, type XErrorMappingResult } from "./error-mapping";

const X_CREATE_POST_URL = "https://api.x.com/2/tweets";

/** X's own documented typical response time is well under this; generous enough that a slow-but-healthy call still succeeds, short enough a hung request never blocks the outbox's own per-tick time budget. */
const X_REQUEST_TIMEOUT_MS = 10_000;

export type XClientResult = { ok: true; id: string } | ({ ok: false } & XErrorMappingResult);

interface CreatePostSuccessBody {
  data: { id: string };
}

function isCreatePostSuccessBody(value: unknown): value is CreatePostSuccessBody {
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
 */
export async function createXPost(text: string, accessToken: string): Promise<XClientResult> {
  const result = await fetchWithTimeout(
    X_CREATE_POST_URL,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ text }),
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
  const body = await parseJsonSafely(response);

  if (response.ok) {
    if (isCreatePostSuccessBody(body)) {
      return { ok: true, id: body.data.id };
    }

    // 2xx but not shaped like the documented success body — never trust
    // it enough to invent an id. Treated as a retryable server-side
    // anomaly, not a content problem on Cheapskit's side.
    console.error("[x-publisher] unexpected 2xx response shape from X API");

    return {
      ok: false,
      providerErrorCode: "server_error",
      retryable: true,
      safeErrorSummary: "X API returned an unexpected response shape.",
    };
  }

  return { ok: false, ...mapXHttpErrorToPublishFailure(response.status, body) };
}
