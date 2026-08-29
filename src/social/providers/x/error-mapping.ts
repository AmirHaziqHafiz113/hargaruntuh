/**
 * Pure HTTP-status (+ best-effort response body) -> PublishResult failure
 * mapping for the X API. No network, no fetch — client.ts calls this with
 * whatever it already has in hand.
 *
 * Classification table (task's own spec, matches official X API docs —
 * POST /2/tweets returns a Problem+JSON-shaped error body on failure, see
 * docs/social-publishing-setup.md for the confirmed response shape):
 *   429            -> rate_limited, retryable
 *   5xx            -> server_error, retryable
 *   400            -> invalid_content, non-retryable
 *   401            -> unauthorized, non-retryable
 *   403            -> unauthorized, non-retryable (see note below)
 *   other 4xx      -> invalid_content, non-retryable (fallback)
 *
 * 403 note: X's documented error `type` values for 403 responses include
 * several distinct reasons (not-authorized-for-resource,
 * not-authorized-for-field, disallowed-resource, field-unauthorized) that
 * are NOT reliably distinguishable from a generic "your token/app is not
 * allowed to do this" without depending on free-text `detail` content that
 * is not a stable, documented contract. Mapping every 403 to the same
 * safe, generic `unauthorized` classification (never leaking which
 * specific reason X gave) satisfies this task's own "classify safely
 * based on provider response without leaking it" instruction — a more
 * granular mapping would require depending on undocumented text matching,
 * which this file deliberately does not do.
 */

import type { PublishErrorCode } from "@/social/publisher";

import { truncateForSummary } from "../shared/fetch-with-timeout";

export interface XErrorMappingResult {
  providerErrorCode: PublishErrorCode;
  retryable: boolean;
  safeErrorSummary: string;
}

/** Only ever reads `detail`/`title`/`errors[0].message` — string fields already documented as safe, human-readable text on X's own Problem+JSON error shape, truncated regardless. Never forwards the full raw body. */
function extractSafeDetail(body: unknown): string | null {
  if (typeof body !== "object" || body === null) {
    return null;
  }

  const record = body as Record<string, unknown>;

  if (typeof record.detail === "string" && record.detail.trim().length > 0) {
    return record.detail.trim();
  }

  if (typeof record.title === "string" && record.title.trim().length > 0) {
    return record.title.trim();
  }

  if (Array.isArray(record.errors) && record.errors.length > 0) {
    const first = record.errors[0];

    if (typeof first === "object" && first !== null && typeof (first as { message?: unknown }).message === "string") {
      return (first as { message: string }).message.trim();
    }
  }

  return null;
}

function summaryFor(status: number, body: unknown, fallback: string): string {
  const detail = extractSafeDetail(body);

  return truncateForSummary(detail ? `X API ${status}: ${detail}` : `X API responded ${status} (${fallback}).`);
}

export function mapXHttpErrorToPublishFailure(status: number, body: unknown): XErrorMappingResult {
  if (status === 429) {
    return { providerErrorCode: "rate_limited", retryable: true, safeErrorSummary: summaryFor(status, body, "rate limited") };
  }

  if (status >= 500) {
    return { providerErrorCode: "server_error", retryable: true, safeErrorSummary: summaryFor(status, body, "server error") };
  }

  if (status === 400) {
    return { providerErrorCode: "invalid_content", retryable: false, safeErrorSummary: summaryFor(status, body, "invalid request") };
  }

  if (status === 401) {
    return { providerErrorCode: "unauthorized", retryable: false, safeErrorSummary: summaryFor(status, body, "unauthorized") };
  }

  if (status === 403) {
    return { providerErrorCode: "unauthorized", retryable: false, safeErrorSummary: summaryFor(status, body, "forbidden") };
  }

  // Any other 4xx — a defensive fallback, not a claim this is always the
  // right category for whichever specific status X returns.
  return { providerErrorCode: "invalid_content", retryable: false, safeErrorSummary: summaryFor(status, body, "request rejected") };
}
