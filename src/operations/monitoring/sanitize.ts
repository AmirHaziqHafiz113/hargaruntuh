/**
 * Metadata sanitization — the actual enforcement point behind this task's
 * "never store secrets/raw credentials/full uploaded feeds/visitor
 * data/stack traces containing env values" requirement. Pure, no database,
 * no clock — every rule here is a plain value transform.
 *
 * Mirrors the same "whitelist known-safe shape, truncate strings, cap
 * array/object sizes" convention src/ingestion/ingest.ts's own
 * listingSnapshot()/rawSnapshot() already established for exactly the same
 * reason (a diagnostic payload that might otherwise carry something
 * sensitive) — reimplemented locally rather than imported, since this
 * module has its own, narrower value shape (SafeMetadataValue is strictly
 * primitive; ingest.ts's snapshots allow nested arrays of known shape).
 */

import type { SafeMetadata, SafeMetadataValue } from "./types";

/** How many top-level metadata keys survive sanitization — a defensive cap, not a real expected size (every wired call site in this task passes well under this). */
const MAX_METADATA_KEYS = 20;

/** How long a single string value (metadata value or summary) may be before truncation. */
const MAX_STRING_LENGTH = 300;

const MAX_SUMMARY_LENGTH = 500;

/**
 * Key names that must NEVER survive into stored metadata, regardless of
 * what value they hold — matched case-insensitively, and matched as a
 * SUBSTRING (not just a whole-word match) so close variants
 * (apiKey/api_key/API-KEY, appSecret, authToken, ...) are all caught by
 * one rule rather than an ever-growing exact-name list.
 */
const SECRET_KEY_PATTERN = /secret|password|passwd|token|credential|authorization|api[_-]?key|private[_-]?key/i;

const REDACTED_VALUE = "[redacted]";

function truncate(value: string, maxLength: number): string {
  return value.length > maxLength ? `${value.slice(0, maxLength)}…` : value;
}

function isSafeMetadataValue(value: unknown): value is SafeMetadataValue {
  return value === null || typeof value === "string" || typeof value === "number" || typeof value === "boolean";
}

/**
 * Sanitizes one raw metadata object into something safe to store:
 *
 *  - only OWN, enumerable, primitive-valued keys survive (no nested
 *    objects/arrays/functions — a stack trace, a raw request/response body,
 *    or an uploaded feed's contents are exactly the KIND of thing this
 *    excludes just by virtue of not being a flat primitive)
 *  - any key matching SECRET_KEY_PATTERN has its VALUE replaced with
 *    "[redacted]" — the key itself is kept (so it's visible that
 *    redaction happened, useful for debugging what WOULD have been there),
 *    but the value never survives
 *  - a non-finite number (NaN/Infinity) is dropped — not a meaningful
 *    metric to store
 *  - every surviving string is length-capped (MAX_STRING_LENGTH)
 *  - the whole object is capped at MAX_METADATA_KEYS keys (excess keys are
 *    dropped, not truncated — first-seen order wins)
 *
 * Never throws: a genuinely malformed input (not even an object) just
 * produces `{}`.
 */
export function sanitizeEventMetadata(raw: Record<string, unknown> | null | undefined): SafeMetadata {
  if (raw === null || raw === undefined || typeof raw !== "object") {
    return {};
  }

  const result: SafeMetadata = {};
  let keyCount = 0;

  for (const key of Object.keys(raw)) {
    if (keyCount >= MAX_METADATA_KEYS) {
      break;
    }

    const value = raw[key];

    if (SECRET_KEY_PATTERN.test(key)) {
      result[key] = REDACTED_VALUE;
      keyCount += 1;
      continue;
    }

    if (!isSafeMetadataValue(value)) {
      // Not a primitive (object/array/function/undefined/symbol) — dropped
      // entirely rather than stringified, since stringifying an arbitrary
      // nested object is exactly how a stack trace or a raw payload would
      // otherwise sneak in as a "string".
      continue;
    }

    if (typeof value === "number" && !Number.isFinite(value)) {
      continue;
    }

    result[key] = typeof value === "string" ? truncate(value, MAX_STRING_LENGTH) : value;
    keyCount += 1;
  }

  return result;
}

/**
 * Sanitizes a human-written summary string — trimmed and length-capped,
 * matching operational_events_summary_max_length (migration 0015). Callers
 * must build `summary` from known-safe, already-classified facts (a status
 * enum, a count, a source name) — never by interpolating a raw
 * error.message/stack, which could itself contain something sensitive
 * (e.g. a connection string embedded in a driver error). This function
 * only bounds length; it cannot detect a secret embedded in an
 * otherwise-plausible sentence, so the DISCIPLINE belongs to every call
 * site (see record-event.ts and every wired boundary's own doc).
 */
export function sanitizeEventSummary(raw: string): string {
  const trimmed = raw.trim();

  return truncate(trimmed, MAX_SUMMARY_LENGTH);
}
