/**
 * Simple quality circuit breaker (task item 14). Pure — no database, no
 * network. Detects "this run's product-confirmation rate collapsed
 * unexpectedly" so a site redesign or anti-bot block can be FLAGGED for
 * admin attention, never used as a reason to delete or deactivate
 * existing catalog data.
 *
 * Deliberately conservative and simple: a single ratio threshold, only
 * evaluated once a MINIMUM sample size has actually been checked (a run
 * of 1-2 pages is too small to draw any conclusion from — flagging it
 * would just be noise). Nothing in this module — or anywhere in
 * collector.ts/normalize.ts/the ingestion engine — ever deletes or
 * deactivates a listing because extraction failed; this is purely an
 * ADVISORY signal surfaced to an admin.
 */

/** Below this many checked pages, the confirmation ratio is too noisy to judge — no flag either way. */
const MIN_SAMPLE_SIZE = 5;

/** Below this fraction of checked pages confirming as real products, the run is flagged — conservative on purpose: a genuinely healthy source usually confirms most of what discovery already classified as `product`. */
const MIN_HEALTHY_CONFIRMATION_RATIO = 0.2;

export interface QualityGuardInput {
  /** How many candidate pages this run actually fetched/evaluated. */
  pagesChecked: number;
  /** How many of those were confirmed (or probable) products. */
  productsRecognized: number;
}

export interface QualityGuardResult {
  flagged: boolean;
  reason: string | null;
}

export function detectCollectionQualityRegression(input: QualityGuardInput): QualityGuardResult {
  if (input.pagesChecked < MIN_SAMPLE_SIZE) {
    return { flagged: false, reason: null };
  }

  const ratio = input.productsRecognized / input.pagesChecked;

  if (ratio < MIN_HEALTHY_CONFIRMATION_RATIO) {
    return {
      flagged: true,
      reason: `Only ${input.productsRecognized} of ${input.pagesChecked} checked pages were recognized as products (${Math.round(ratio * 100)}%) — this may indicate a site redesign, extraction breakage, or anti-bot blocking. Existing catalog data was left untouched; review before relying on this run.`,
    };
  }

  return { flagged: false, reason: null };
}
