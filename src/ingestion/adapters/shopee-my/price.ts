/**
 * MYR price parsing for Shopee catalog items.
 *
 * Pure and dependency-free: no database, no network. Exists because Shopee's
 * own API history is inconsistent about price representation — a real
 * provider may hand back a clean number, a numeric string, or a formatted
 * string like "RM 1,299.00" — and the generic engine's own money validation
 * (src/ingestion/validation.ts) only ever accepts `typeof value === "number"`,
 * so unit/format conversion has to happen here, at the Shopee-specific
 * layer, before a value ever reaches that shared validation.
 *
 * Deliberately does NOT reject invalid input itself. An unparseable value
 * becomes `NaN` (required field) or `undefined` (optional field, genuinely
 * absent only) and is left to flow into validateListing()'s own
 * requireMoney/optionalMoney checks, which already produce a proper,
 * diagnosable validation_failed issue for a non-finite/non-numeric price —
 * the same "adapter translates, engine validates" split every adapter in
 * this codebase follows (see local-fixture-adapter.ts's own doc comment).
 */

/**
 * Parses a MYR amount from whatever shape a Shopee-adjacent provider might
 * hand back. Accepts a finite number as-is (including negative — this
 * function does not enforce business rules, only format conversion) or a
 * string, stripping an "RM" prefix/suffix and thousands-separator commas
 * before parsing. Returns `NaN` — never throws — when the value cannot be
 * parsed at all, so a required-field caller can pass it straight through to
 * validateListing() and let it surface as a normal validation issue.
 */
export function parseMyrAmount(raw: unknown): number {
  if (typeof raw === "number") {
    return raw;
  }

  if (typeof raw !== "string") {
    return Number.NaN;
  }

  const cleaned = raw
    .trim()
    .replace(/rm/gi, "")
    .replace(/,/g, "")
    .trim();

  if (cleaned.length === 0) {
    return Number.NaN;
  }

  return Number(cleaned);
}

/**
 * Same parsing as parseMyrAmount, but distinguishes "field genuinely absent"
 * (null/undefined/blank string -> `undefined`, a valid, silently-omitted
 * optional value) from "field present but garbled" (still becomes `NaN` via
 * parseMyrAmount, so it surfaces as a validation issue rather than being
 * silently dropped — mirrors how src/ingestion/validation.ts's own
 * optionalUrl() treats a malformed-but-present URL as an issue, not a quiet
 * omission).
 */
export function parseOptionalMyrAmount(raw: unknown): number | undefined {
  if (raw === undefined || raw === null) {
    return undefined;
  }

  if (typeof raw === "string" && raw.trim().length === 0) {
    return undefined;
  }

  return parseMyrAmount(raw);
}
