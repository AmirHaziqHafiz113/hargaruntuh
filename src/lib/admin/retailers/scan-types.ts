/**
 * View model for the ONE "Scan" admin action (Part 1/2/3/20) — used both by
 * "Add Retailer"'s automatic post-create scan and by the manual "Scan Now"
 * button. Same idle/ok/error shape convention as every other
 * useActionState-driven admin action in this codebase, plus a distinct
 * "ai_unavailable" state (Part 2: retailer/discovery still stand, only the
 * AI half of the scan is retryable).
 */

import type { RetailerScoutCandidateVerdict } from "@/ai/retailer-scout/types";

export interface ScanSummaryDisplay {
  pagesDiscovered: number;
  candidatesAnalyzed: number;
  /** Lower-priority candidates deferred by the evidence-fetch budget this run (Step 0 Part 9/11/13) — reconsidered on a future Scan Now. */
  candidatesDeferred: number;
  dealPagesRegistered: number;
  verdicts: RetailerScoutCandidateVerdict[];
  aiProvider: string;
  aiModel: string;
}

export type ScanRetailerActionState =
  | { status: "idle" }
  | { status: "ok"; summary: ScanSummaryDisplay }
  | { status: "ai_unavailable"; message: string; pagesDiscovered: number }
  | { status: "error"; message: string };

export const IDLE_SCAN_RETAILER_STATE: ScanRetailerActionState = { status: "idle" };
