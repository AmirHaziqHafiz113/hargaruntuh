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
 * RESOLVED (Verifier-hardening follow-up 2): earlier revisions of this
 * pipeline had no place to persist a fingerprint across ticks, so the
 * "unchanged" comparison had to be approximated from the scalar
 * `listings.current_price`/`original_price`/`stock_status` columns alone —
 * meaning the evidence-TYPE dimension (currentPriceEvidence/
 * referencePriceEvidence) could never actually make two fingerprints
 * differ. That gap is closed: `listings.ai_verification.fingerprint`
 * (0024_listings_ai_verification.sql, src/deals/ai-verification-state.ts)
 * now persists the EXACT fingerprint a verify() call was based on,
 * including evidence type, so createVerifiedWebsiteDealCandidate() (src/
 * deals/website-candidate.ts) can compare "the fingerprint I'd compute
 * right now" against "the one already on file" precisely — an evidence-type
 * change alone (e.g. HTML_STRIKETHROUGH_PRICE -> SCHEMA_ORG_LIST_PRICE at
 * identical prices) now correctly makes an already-VERIFIED listing
 * eligible again. The scalar price columns remain factual storage only,
 * never part of AI-verifier dedupe (see ai-verification-state.ts's own
 * "source of truth" doc).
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
