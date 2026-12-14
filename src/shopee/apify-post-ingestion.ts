/**
 * The adapter's afterIngestion work for Apify: run the capped, budgeted Shopee
 * verification, then record what happened. Verification logic is untouched —
 * this only sequences the two and isolates failures:
 *   - a verification that blows up becomes a "failed" report (never rethrown);
 *   - an observability write that fails is logged and ignored.
 * Neither can change the (already finalized) import run's status.
 */

import "server-only";

import { toApifyVerificationReport, verifyApifyShopeeCandidates, type VerifyApifyShopeeCandidatesDeps } from "./apify-verification";
import { buildApifyVerificationReport, type ApifyShopeeVerificationReport } from "./apify-verification-report";
import { recordApifyVerificationOutcome, type ApifyObservabilityDeps } from "./apify-verification-observability";
import type { PersistedIngestionItem } from "@/ingestion/types";

export interface ApifyPostIngestionDeps {
  verify?: VerifyApifyShopeeCandidatesDeps;
  observability?: ApifyObservabilityDeps;
  recordOutcome?: typeof recordApifyVerificationOutcome;
  verifyFn?: typeof verifyApifyShopeeCandidates;
}

export async function runApifyPostIngestion(
  persisted: readonly PersistedIngestionItem[],
  context: { runId: string; sourceId: string; runMetadata?: Record<string, unknown> },
  deps: ApifyPostIngestionDeps = {}
): Promise<ApifyShopeeVerificationReport> {
  const verifyFn = deps.verifyFn ?? verifyApifyShopeeCandidates;
  const recordOutcome = deps.recordOutcome ?? recordApifyVerificationOutcome;
  let report: ApifyShopeeVerificationReport;

  try {
    report = toApifyVerificationReport(await verifyFn(persisted, deps.verify));
  } catch (error) {
    console.error("[shopee-apify] post-ingestion verification threw:", error instanceof Error ? error.message : "unknown error");

    report = buildApifyVerificationReport({
      persisted: persisted.length,
      eligible: 0,
      failedPrefilter: 0,
      skippedUnchangedPrice: 0,
      deferredBudgetUpfront: 0,
      attempted: 0,
      outcomes: [],
      failed: 1,
      budget: null,
    });
  }

  try {
    await recordOutcome(context, report, deps.observability);
  } catch (error) {
    console.error("[shopee-apify] recording the verification outcome threw:", error instanceof Error ? error.message : "unknown error");
  }

  return report;
}
