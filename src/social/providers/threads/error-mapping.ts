/**
 * Pure HTTP-status (+ Graph API error body) -> PublishResult failure
 * mapping for the Threads API. No network — client.ts calls this with
 * whatever it already has.
 *
 * The Threads API reuses Meta's standard Graph API error shape:
 *   { "error": { "message", "type", "code", "error_subcode", "fbtrace_id" } }
 * (official Meta for Developers Graph API error-handling docs — see
 * docs/social-publishing-setup.md). Two signals are combined here because
 * Meta's platform does not always use the HTTP status code the way X does
 * — throttling in particular is commonly reported via a Graph API `code`
 * (4, 17, or 341) rather than a 429 status:
 *   1. HTTP status — same taxonomy as X's mapping (429/5xx/400/401/403/other 4xx).
 *   2. Graph API `error.code` — 190 (token expired/invalid) reclassifies
 *      to `unauthorized` regardless of the HTTP status that carried it;
 *      4/17/341 (throttling) reclassify to `rate_limited` regardless of
 *      HTTP status.
 *
 * `account_revoked` is deliberately never produced here: distinguishing
 * "token merely expired" (code 190, recoverable by re-authenticating) from
 * "the Threads user permanently revoked this app's access" is not reliably
 * derivable from the documented fields alone without depending on
 * free-text `error.message` content, which is not a stable contract. Both
 * map to `unauthorized` — see the same reasoning in
 * src/social/providers/x/error-mapping.ts's own 403 note.
 */

import type { PublishErrorCode } from "@/social/publisher";

import { truncateForSummary } from "../shared/fetch-with-timeout";

export interface ThreadsErrorMappingResult {
  providerErrorCode: PublishErrorCode;
  retryable: boolean;
  safeErrorSummary: string;
}

interface GraphApiErrorBody {
  code: number | null;
  message: string | null;
}

function extractGraphError(body: unknown): GraphApiErrorBody {
  if (typeof body !== "object" || body === null) {
    return { code: null, message: null };
  }

  const error = (body as Record<string, unknown>).error;

  if (typeof error !== "object" || error === null) {
    return { code: null, message: null };
  }

  const record = error as Record<string, unknown>;

  return {
    code: typeof record.code === "number" ? record.code : null,
    message: typeof record.message === "string" && record.message.trim().length > 0 ? record.message.trim() : null,
  };
}

const RATE_LIMIT_GRAPH_CODES = new Set([4, 17, 341]);
const TOKEN_EXPIRED_GRAPH_CODE = 190;

function summaryFor(status: number, message: string | null, fallback: string): string {
  return truncateForSummary(message ? `Threads API ${status}: ${message}` : `Threads API responded ${status} (${fallback}).`);
}

export function mapThreadsHttpErrorToPublishFailure(status: number, body: unknown): ThreadsErrorMappingResult {
  const { code, message } = extractGraphError(body);

  if (code !== null && RATE_LIMIT_GRAPH_CODES.has(code)) {
    return { providerErrorCode: "rate_limited", retryable: true, safeErrorSummary: summaryFor(status, message, "rate limited") };
  }

  if (code === TOKEN_EXPIRED_GRAPH_CODE) {
    return { providerErrorCode: "unauthorized", retryable: false, safeErrorSummary: summaryFor(status, message, "token invalid/expired") };
  }

  if (status === 429) {
    return { providerErrorCode: "rate_limited", retryable: true, safeErrorSummary: summaryFor(status, message, "rate limited") };
  }

  if (status >= 500) {
    return { providerErrorCode: "server_error", retryable: true, safeErrorSummary: summaryFor(status, message, "server error") };
  }

  if (status === 400) {
    return { providerErrorCode: "invalid_content", retryable: false, safeErrorSummary: summaryFor(status, message, "invalid request") };
  }

  if (status === 401) {
    return { providerErrorCode: "unauthorized", retryable: false, safeErrorSummary: summaryFor(status, message, "unauthorized") };
  }

  if (status === 403) {
    return { providerErrorCode: "unauthorized", retryable: false, safeErrorSummary: summaryFor(status, message, "forbidden") };
  }

  return { providerErrorCode: "invalid_content", retryable: false, safeErrorSummary: summaryFor(status, message, "request rejected") };
}
