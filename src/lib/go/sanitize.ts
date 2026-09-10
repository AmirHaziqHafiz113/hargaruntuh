/**
 * Pure input sanitization for the /go/[listingId] redirect route. No
 * database, no clock — every function here is a straightforward check
 * against a fixed, conservative allowlist.
 */

const MAX_TOKEN_LENGTH = 50;
const SAFE_TOKEN_PATTERN = /^[A-Za-z0-9_-]+$/;

/**
 * A short analytics token (`placement`/`campaign`): trimmed, bounded length,
 * letters/digits/hyphen/underscore only. Anything else — too long, empty,
 * unexpected characters — becomes null rather than rejecting the whole
 * request; this is optional metadata, not worth failing a shopping click
 * over.
 */
export function sanitizeAnalyticsToken(raw: string | null): string | null {
  if (raw === null) {
    return null;
  }

  const trimmed = raw.trim();

  if (trimmed.length === 0 || trimmed.length > MAX_TOKEN_LENGTH) {
    return null;
  }

  return SAFE_TOKEN_PATTERN.test(trimmed) ? trimmed : null;
}

/**
 * A bounded, privacy-conscious representation of an incoming Referer header:
 * hostname only, NEVER the path or query string (which can carry sensitive
 * data from the referring page). Null for a missing or unparseable header.
 */
export function extractRefererHostname(referer: string | null): string | null {
  if (referer === null || referer.trim().length === 0) {
    return null;
  }

  try {
    return new URL(referer).hostname || null;
  } catch {
    return null;
  }
}

/**
 * G/H: the recommended source allow-list (task section 4). "other" is a
 * genuine, storable value — distinct from `null` ("no source parameter was
 * given at all").
 */
export const ALLOWED_CLICK_SOURCES = ["x", "threads", "facebook", "google", "direct", "email", "other"] as const;
export type AllowedClickSource = (typeof ALLOWED_CLICK_SOURCES)[number];

const ALLOWED_CLICK_SOURCE_SET: ReadonlySet<string> = new Set(ALLOWED_CLICK_SOURCES);
const MAX_SOURCE_LENGTH = 100;

/**
 * H: normalizes a raw `src`/`social` query parameter against
 * ALLOWED_CLICK_SOURCES. Missing/empty -> null ("no attribution given" —
 * distinct from an explicit but unrecognized value). Present but not on
 * the allowlist -> "other" (a genuine, deliberate attribution, just not
 * one of the named channels) UNLESS the raw value is implausibly long
 * (`MAX_SOURCE_LENGTH`), which is treated as garbage/abuse input and
 * discarded entirely (null) rather than dignified with "other" — the "do
 * not allow arbitrary giant strings" requirement.
 */
export function sanitizeSource(raw: string | null): AllowedClickSource | null {
  if (raw === null) {
    return null;
  }

  const trimmed = raw.trim().toLowerCase();

  if (trimmed.length === 0) {
    return null;
  }

  if (trimmed.length > MAX_SOURCE_LENGTH) {
    return null;
  }

  return ALLOWED_CLICK_SOURCE_SET.has(trimmed) ? (trimmed as AllowedClickSource) : "other";
}

const ALLOWED_REDIRECT_PROTOCOLS = new Set(["http:", "https:"]);

/**
 * Parses a candidate redirect destination and enforces an http(s)-only
 * allowlist. Returns null for anything malformed or using a disallowed
 * protocol (javascript:, data:, file:, ftp:, ...) — the caller must never
 * redirect when this returns null.
 */
export function parseSafeRedirectUrl(raw: string | null | undefined): URL | null {
  if (raw === null || raw === undefined) {
    return null;
  }

  const trimmed = raw.trim();

  if (trimmed.length === 0) {
    return null;
  }

  let parsed: URL;

  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  return ALLOWED_REDIRECT_PROTOCOLS.has(parsed.protocol) ? parsed : null;
}
