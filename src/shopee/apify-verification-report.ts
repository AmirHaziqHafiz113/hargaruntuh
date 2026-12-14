/**
 * The operator-facing outcome of the post-ingestion Apify Shopee
 * verification — a small, structured summary stored in
 * `import_runs.metadata.apifyShopeeVerification` (existing jsonb column, no
 * new table/migration) and rendered on the admin import-run detail.
 *
 * Pure: no database, no network, no server-only imports (the admin UI parses
 * and labels it too). It only RE-EXPRESSES what the verification already
 * decided — it never influences it. Every code below is derived from a
 * provable signal (the pipeline's own result status, the budget's own
 * exhausted flag, the selection counts); anything the code cannot tell apart
 * is reported under the broader code rather than guessed.
 */

import type { AnalyzeShopeeLinkResult } from "./types";

export const APIFY_VERIFICATION_RESULT_CODES = [
  "activated",
  "failed",
  "deferred_budget",
  "ai_unavailable",
  "insufficient_market_evidence",
  "weak_or_rejected",
  "already_active",
  "skipped_existing_manual_deal",
  "skipped_unchanged_price",
  "no_candidates",
] as const;

export type ApifyVerificationResultCode = (typeof APIFY_VERIFICATION_RESULT_CODES)[number];

/** Shown on ALREADY_EXISTS when a manually-managed deal owns the listing — the one reliable way to tell it from an unchanged automated deal. Exported so analyze.ts and the classifier cannot drift apart. */
export const MANUAL_DEAL_EXISTS_REASON = "A manually-managed Shopee deal already exists for this listing — automated discovery leaves it alone.";

/** Compact deterministic price-intelligence diagnostics for one candidate (no model text, no secrets). */
export interface ApifyCandidateIntelligence {
  referenceSource: string;
  confidence: string;
  dealConfidence: string;
  safeForAutomatedActivation: boolean;
  historyQuality: string;
  historicalPosition: string;
  marketRetailerCount: number;
  marketObservationCount: number;
  newestObservationAgeDays: number | null;
  discountVsReferencePct: number | null;
  rejectedObservations: number;
}

export interface ApifyCandidateOutcome {
  listingId: string;
  itemId: string;
  result: ApifyVerificationResultCode;
  intelligence?: ApifyCandidateIntelligence;
}

export interface ApifyVerificationReportInput {
  persisted: number;
  eligible: number;
  failedPrefilter: number;
  skippedUnchangedPrice: number;
  deferredBudgetUpfront: number;
  /** Pipeline calls that were started (completed or threw). */
  attempted: number;
  /** One entry per pipeline call that COMPLETED (did not throw). */
  outcomes: ApifyCandidateOutcome[];
  failed: number;
  /** Verifications whose optional market evidence stopped at its allowance (informational — not a deferral). */
  evidenceCapped?: number;
  budget: { used: number; limit: number } | null;
}

export interface ApifyShopeeVerificationReport {
  version: 1;
  recordedAt: string;
  /** The single most significant outcome across the run (see RESULT_PRIORITY). */
  result: ApifyVerificationResultCode;
  attempted: number;
  /** Pipeline calls that completed without throwing. */
  verified: number;
  activated: number;
  /** Verifications not completed because the request budget ran out (before or during the market comparison). */
  deferred: number;
  /** Candidates left alone on purpose: unchanged price, or a manual deal already owns the listing. */
  skipped: number;
  counts: {
    persisted: number;
    eligible: number;
    failedPrefilter: number;
    skippedUnchangedPrice: number;
    skippedExistingManualDeal: number;
    deferredBudgetUpfront: number;
    deferredBudgetMidRun: number;
    weakOrRejected: number;
    insufficientMarketEvidence: number;
    aiUnavailable: number;
    alreadyActive: number;
    failed: number;
    /** Optional market evidence stopped at its allowance. The verification still completed with the evidence gathered. */
    optionalEvidenceCapped?: number;
  };
  budget: { used: number; limit: number } | null;
  candidates: ApifyCandidateOutcome[];
}

/**
 * Maps one COMPLETED pipeline result to an operator code. `judgeDeferred` is
 * true only when the pipeline's judge was deliberately NOT called because the
 * capacity reserved for the judgement was not intact (a genuine required-step
 * shortage). Optional evidence stopping at its allowance is NOT that: the
 * verification still ran to a verdict, so it is classified by its verdict
 * ("not enough market evidence", "weak", ...), never as a budget deferral.
 */
export function classifyPipelineResult(result: Pick<AnalyzeShopeeLinkResult, "status"> & { verdictReason?: string }, judgeDeferred: boolean): ApifyVerificationResultCode {
  switch (result.status) {
    case "STRONG_DEAL":
      return "activated";
    case "ALREADY_EXISTS":
      return result.verdictReason === MANUAL_DEAL_EXISTS_REASON ? "skipped_existing_manual_deal" : "already_active";
    case "IGNORE":
    case "WATCH":
    case "NOT_A_DEAL":
      return "weak_or_rejected";
    case "MARKET_BENCHMARK_UNAVAILABLE":
      return "insufficient_market_evidence";
    case "AI_UNAVAILABLE":
      return judgeDeferred ? "deferred_budget" : "ai_unavailable";
    default:
      return "failed";
  }
}

/** Most significant first. A run with one candidate has exactly one outcome; this only matters for future multi-candidate runs. */
const RESULT_PRIORITY: readonly ApifyVerificationResultCode[] = APIFY_VERIFICATION_RESULT_CODES;

export function buildApifyVerificationReport(input: ApifyVerificationReportInput, now: Date = new Date()): ApifyShopeeVerificationReport {
  const count = (code: ApifyVerificationResultCode) => input.outcomes.filter((outcome) => outcome.result === code).length;
  const deferredMidRun = count("deferred_budget");
  const skippedExistingManualDeal = count("skipped_existing_manual_deal");
  const codes: ApifyVerificationResultCode[] = input.outcomes.map((outcome) => outcome.result);

  if (input.failed > 0) codes.push("failed");
  if (input.deferredBudgetUpfront > 0) codes.push("deferred_budget");
  if (codes.length === 0 && input.skippedUnchangedPrice > 0) codes.push("skipped_unchanged_price");

  const result = RESULT_PRIORITY.find((code) => codes.includes(code)) ?? "no_candidates";

  return {
    version: 1,
    recordedAt: now.toISOString(),
    result,
    attempted: input.attempted,
    verified: input.outcomes.length,
    activated: count("activated"),
    deferred: input.deferredBudgetUpfront + deferredMidRun,
    skipped: input.skippedUnchangedPrice + skippedExistingManualDeal,
    counts: {
      persisted: input.persisted,
      eligible: input.eligible,
      failedPrefilter: input.failedPrefilter,
      skippedUnchangedPrice: input.skippedUnchangedPrice,
      skippedExistingManualDeal,
      deferredBudgetUpfront: input.deferredBudgetUpfront,
      deferredBudgetMidRun: deferredMidRun,
      weakOrRejected: count("weak_or_rejected"),
      insufficientMarketEvidence: count("insufficient_market_evidence"),
      aiUnavailable: count("ai_unavailable"),
      alreadyActive: count("already_active"),
      failed: input.failed,
      optionalEvidenceCapped: input.evidenceCapped ?? 0,
    },
    budget: input.budget,
    candidates: input.outcomes,
  };
}

/** One human-readable line for the admin UI and the (failure-only) operational event. */
export function describeApifyVerificationResult(code: ApifyVerificationResultCode): string {
  switch (code) {
    case "activated":
      return "A deal was verified and activated.";
    case "failed":
      return "Verification failed unexpectedly. The listing and price history were kept; no deal was created or changed.";
    case "deferred_budget":
      return "Verification was deferred because the request budget was insufficient to finish the market comparison. No deal was created; the listing and price history were kept.";
    case "ai_unavailable":
      return "The AI deal judge was unavailable. No deal was created; it can be retried on a later run.";
    case "insufficient_market_evidence":
      return "Verification finished without enough market evidence to judge the deal. No deal was created.";
    case "weak_or_rejected":
      return "Verification finished and the product was not strong enough to publish. No deal was created.";
    case "already_active":
      return "An automated deal for this listing already exists and was left unchanged.";
    case "skipped_existing_manual_deal":
      return "A manually-managed deal already owns this listing, so automated verification left it alone.";
    case "skipped_unchanged_price":
      return "Skipped: the listing's price had not changed since it was last observed.";
    case "no_candidates":
      return "No product passed the pre-filter, so nothing was verified.";
  }
}

/**
 * Reads the report back out of an `import_runs.metadata` value. Returns null
 * for anything that is not a well-formed report (old runs, other sources,
 * hand-edited rows) — never throws.
 */
export function parseApifyVerificationReport(metadata: unknown): ApifyShopeeVerificationReport | null {
  if (metadata === null || typeof metadata !== "object" || Array.isArray(metadata)) {
    return null;
  }

  const raw = (metadata as Record<string, unknown>).apifyShopeeVerification;

  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }

  const record = raw as Record<string, unknown>;

  if (record.version !== 1 || typeof record.result !== "string" || !(APIFY_VERIFICATION_RESULT_CODES as readonly string[]).includes(record.result)) {
    return null;
  }

  for (const key of ["attempted", "verified", "activated", "deferred", "skipped"] as const) {
    if (typeof record[key] !== "number") {
      return null;
    }
  }

  if (typeof record.recordedAt !== "string" || record.counts === null || typeof record.counts !== "object") {
    return null;
  }

  return raw as ApifyShopeeVerificationReport;
}
