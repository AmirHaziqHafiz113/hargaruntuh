/**
 * DEAL EVIDENCE FINGERPRINT (Step 1 Part 6) — a small, deterministic,
 * VERSIONED digest of the exact factual evidence a DealVerifier call would
 * be based on for one product. Pure — no database, no network.
 *
 * Purpose: unchanged periodically-rechecked products were reaching
 * DeepSeek's DealVerifier every single minute even though their underlying
 * price/availability facts had not moved at all — a real, ongoing DeepSeek
 * cost with zero new information. This fingerprint lets a caller compare
 * "the facts I'd send AI right now" against "the facts I sent (or would
 * have sent) last time" and skip the AI call entirely when they are
 * byte-identical.
 *
 * IMPORTANT — current limitation (see the Step 1 final report's Part 9/19
 * for the full audit): `currentPriceEvidence`/`referencePriceEvidence` and
 * `previousObservedPrice` are accepted here so the fingerprint's SHAPE
 * matches the full conceptual fact set the task specifies, but no existing
 * database column persists a PRIOR tick's evidence-type/previousObservedPrice
 * pairing — only `listings.current_price`/`original_price`/`stock_status`
 * are actually read back across ticks (known-listing-prices.ts's
 * loadKnownListingFacts). The caller (process-watch-target.ts) therefore
 * passes the SAME evidence-type/previousObservedPrice values on both the
 * "old" and "new" side of a comparison — those two fields can never be
 * what makes two fingerprints differ today; only currentPrice/
 * referencePrice/availability (the columns actually persisted) can. This
 * is a deliberate, honest simplification, not a bug: verdict-aware retry
 * persistence (Part 9/10's full ask) needs a JSONB column that does not
 * exist yet on any of products/listings/price_history, and per Part 9's
 * own instruction this code does not silently add one.
 */

import type { AvailabilityStatus, CurrentPriceEvidence, ReferencePriceEvidence } from "@/ingestion/adapters/web-crawl/types";

import { hashString } from "./fingerprint";

const DEAL_EVIDENCE_FINGERPRINT_VERSION = "v1";

export interface DealEvidenceFacts {
  /** Stable per-product identity — the candidate's own productUrl. */
  identity: string;
  currentPrice: number | null;
  referencePrice: number | null;
  previousObservedPrice: number | null;
  availability: AvailabilityStatus | null;
  currentPriceEvidence: CurrentPriceEvidence | null;
  referencePriceEvidence: ReferencePriceEvidence | null;
}

/** Same input always produces the same output; no clock, no randomness. Prefixed so a future version change (a new fact folded in) never collides with an old fingerprint's hash space. */
export function computeDealEvidenceFingerprint(facts: DealEvidenceFacts): string {
  const canonical = [
    facts.identity,
    facts.currentPrice ?? "",
    facts.referencePrice ?? "",
    facts.previousObservedPrice ?? "",
    facts.availability ?? "",
    facts.currentPriceEvidence ?? "",
    facts.referencePriceEvidence ?? "",
  ].join("|");

  return `${DEAL_EVIDENCE_FINGERPRINT_VERSION}:${hashString(canonical)}`;
}
