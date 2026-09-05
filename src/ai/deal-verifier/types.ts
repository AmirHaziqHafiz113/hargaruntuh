/**
 * Shared contracts for the AI Deal Verifier (Step 1 Part 4/5). Pure types
 * only — no database, no network. Mirrors src/ai/retailer-scout/types.ts's
 * provider-neutral convention: a `DealVerifier` interface a real DeepSeek
 * implementation (deepseek-verifier.ts) satisfies, so callers never depend
 * on DeepSeek-specific shapes.
 *
 * DealVerifier answers ONLY "does this evidence genuinely represent a
 * current product deal, or is the apparent discount misleading/ambiguous?"
 * — never "is this worth publishing" (that's DealJudge, a separate,
 * later stage — see src/watcher/types.ts's DealJudge).
 */

import type { CurrentPriceEvidence, ReferencePriceEvidence } from "@/ingestion/adapters/web-crawl/types";
import type { DealEvidenceType } from "@/watcher/deal-filter";

export const DEAL_VERIFIER_VERDICTS = ["VERIFIED", "UNCERTAIN", "INVALID"] as const;
export type DealVerifierVerdictLabel = (typeof DEAL_VERIFIER_VERDICTS)[number];

/**
 * Which facts were actually, reliably observed — lets the model reason
 * about evidence STRENGTH without it ever needing to guess what wasn't
 * supplied (Part 4's own example shape).
 */
export interface DealVerifierEvidenceFlags {
  currentPriceObserved: boolean;
  referencePriceObserved: boolean;
  previousPriceObserved: boolean;
  appearedOnValidatedDealHub: boolean;
  originalPriceLabelObserved: boolean;
}

/**
 * Compact structured facts only (Part 4) — never full HTML, whole page
 * text, arbitrary scripts, or a giant JSON blob. Every numeric field here
 * was computed deterministically by CODE (src/watcher/deal-filter.ts,
 * src/watcher/known-listing-prices.ts) before this input is ever built —
 * the verifier only ever receives numbers, never derives one itself.
 */
export interface DealVerifierInput {
  productTitle: string;
  retailerName: string;
  productUrl: string;
  sourceDealHubUrl: string;

  /**
   * Production incident follow-up ("previousObservedPrice == currentPrice"
   * misread as disqualifying a genuine RETAILER_REFERENCE discount): the
   * DETERMINISTIC qualification basis — decided by CODE
   * (src/watcher/deal-filter.ts), BEFORE this input is ever built, never
   * inferred or re-derived by the model. "OBSERVED_DROP" means
   * previousObservedPrice is the qualification basis (verify
   * currentPrice < previousObservedPrice); "RETAILER_REFERENCE" means
   * referencePrice is the qualification basis (verify
   * currentPrice < referencePrice) and previousObservedPrice — even if
   * supplied — is NOT relevant to that claim. See deepseek-verifier.ts's
   * own system prompt for the full contract. CODE HANDLES FACTS, AI HANDLES
   * MEANING: this field is that fact, never a question left open for AI
   * judgment.
   */
  evidenceType: DealEvidenceType;

  currentPrice: number;
  /** The detail page's own explicit reference/original price — null when not observed. */
  referencePrice: number | null;
  /**
   * Cheapskit's own previously observed price for this exact listing — null
   * when never observed before (cold start), OR when evidenceType is
   * "RETAILER_REFERENCE" (see this interface's own evidenceType doc):
   * previousObservedPrice is not the qualification basis for that evidence
   * type, so it is deliberately withheld from THIS call rather than sent
   * alongside currentPrice/referencePrice as if it were an equally valid
   * comparison target — the exact ambiguity that let a coincidental
   * previousObservedPrice===currentPrice equality get misread as
   * disqualifying. Cheapskit's real historical value is never lost: it
   * remains persisted separately (deals.reason.previousObservedPrice) even
   * when withheld here.
   */
  previousObservedPrice: number | null;
  /** ISO 4217 currency code the two prices above are denominated in, when known — null when extraction never found one (Step 1 Part 4). */
  currency: string | null;
  /** Which mechanism supplied currentPrice — see src/ingestion/adapters/web-crawl/types.ts's CurrentPriceEvidence doc. Null when unknown. */
  currentPriceEvidence: CurrentPriceEvidence | null;
  /** Which mechanism supplied referencePrice — see ReferencePriceEvidence's own doc. PREVIOUS_OBSERVED_PRICE here means Path A: this "referencePrice" IS previousObservedPrice, not a retailer-stated figure. Null when referencePrice is null. */
  referencePriceEvidence: ReferencePriceEvidence | null;

  calculatedSavings: number;
  calculatedDiscountPercent: number;

  /** The card-local "-NN%" badge shown on the deal hub itself, if any — a retailer CLAIM, never trusted as deal truth on its own. */
  retailerDisplayedDiscountPercent: number | null;

  availability: string | null;

  evidence: DealVerifierEvidenceFlags;

  /**
   * Bounded, short labels ACTUALLY extracted from the page (e.g. "Original
   * Price", "Sale Price", "Save RM800") — never full HTML/text. Capped by
   * config.ts's MAX_EXTRACTED_LABELS/MAX_LABEL_LENGTH before this input is
   * ever built.
   */
  extractedLabels: string[];
}

export interface DealVerifierVerdict {
  verdict: DealVerifierVerdictLabel;
  /** 0-100. */
  confidence: number;
  /** Short, human-readable, safe to log/display — never raw HTML or a stack trace. */
  reason: string;
}

export interface DealVerifierUsage {
  aiProvider: string;
  aiModel: string;
  aiOperation: "deal_verifier";
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  latencyMs: number;
}

export type DealVerifierOutcome =
  | { status: "ok"; verdict: DealVerifierVerdict; usage: DealVerifierUsage }
  | { status: "not_configured" }
  /** timeout / http_429 / http_5xx / empty_content / invalid_json / schema_invalid / etc — see src/ai/deepseek/client.ts's DeepSeekFailureReason. Never crashes the caller; a caller must treat this exactly like UNCERTAIN (retain monitored state, retry later — Part 14). */
  | { status: "unavailable"; reason: string };

/**
 * The AI-provider interface (Part 3) — implementations may be swapped
 * without callers knowing which one is in use. DeepSeek is the first
 * (deepseek-verifier.ts).
 */
export interface DealVerifier {
  verify(input: DealVerifierInput): Promise<DealVerifierOutcome>;
}
