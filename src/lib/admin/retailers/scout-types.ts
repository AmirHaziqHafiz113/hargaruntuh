/**
 * View model for the "Find Deal Pages" admin action
 * (src/lib/admin/retailers/scout-actions.ts). Pure types only — no
 * database.
 */

import type { RetailerScoutCandidateVerdict } from "@/ai/retailer-scout/types";

export interface FindDealPagesSummary {
  candidatesAnalyzed: number;
  verdicts: RetailerScoutCandidateVerdict[];
  registered: number;
  failedFinalQualification: number;
  aiProvider: string;
  aiModel: string;
}

export type FindDealPagesActionState =
  | { status: "idle" }
  | { status: "ok"; summary: FindDealPagesSummary }
  | { status: "error"; message: string };

export const IDLE_FIND_DEAL_PAGES_STATE: FindDealPagesActionState = { status: "idle" };
