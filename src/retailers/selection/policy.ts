/**
 * Deterministic retailer selection. Inputs are facts (enabled flags, capabilities, recent health, cooldown, budget,
 * coverage need); outputs are PRIMARY / SECONDARY / EVIDENCE_ONLY / SKIP with a reason. No scoring model, no learning, no
 * randomness — and a hard cap on how many retailers one run may touch, so discovery can never fan out.
 */

import type { AcquisitionCostClass, RetailerDefinition } from "../types";

export type SelectionRole = "PRIMARY" | "SECONDARY" | "EVIDENCE_ONLY" | "SKIP";
export type SelectionPurpose = "discovery" | "evidence";

export const MAX_RETAILERS_PER_RUN = 3;
const COST_RANK: Record<AcquisitionCostClass, number> = { FREE_DB: 0, FREE_FETCH: 1, LOW_COST: 2, PAID: 3 };

export interface RecentRetailerHealth {
  /** Last N outcomes, newest first. */
  recentOutcomes: ReadonlyArray<"ok" | "failed" | "blocked">;
  lastRunAt: string | null;
}

export interface SelectionCandidate {
  def: RetailerDefinition;
  health: RecentRetailerHealth;
  /** Requests this retailer already used today. */
  usedToday: number;
  /** Does the target product/category still lack independent retailer coverage? */
  needsCoverage: boolean;
}

export interface SelectionDecision {
  retailerId: string;
  role: SelectionRole;
  reason: string;
}

export interface SelectionContext {
  purpose: SelectionPurpose;
  now: Date;
  /** Real request headroom available to this run (e.g. 42 minus what the tick already used). */
  headroom: number;
}

const MIN = 60_000;

function skipReason(candidate: SelectionCandidate, context: SelectionContext): string | null {
  const { def, health } = candidate;
  const op = context.purpose === "discovery" ? def.discoveryEnabled : def.detailEnabled;

  if (!def.enabled || !op) return "disabled";
  if (def.feasibility !== "READY_EXISTING" && def.feasibility !== "PROVIDER_POSSIBLE") return "manual_or_unavailable";

  const needed = context.purpose === "discovery" ? (["DISCOVERY_SEARCH", "CATEGORY_BROWSE"] as const).some((c) => def.capabilities.includes(c)) : def.capabilities.includes("PRODUCT_DETAIL") && def.capabilities.includes("PRICE");

  if (!needed) return "capability_missing";
  if (health.lastRunAt !== null && context.now.getTime() - Date.parse(health.lastRunAt) < def.budget.cooldownMinutes * MIN) return "cooldown";

  const cost = context.purpose === "discovery" ? def.budget.discoveryRequestEstimate : def.budget.detailRequestEstimate;

  if (def.budget.dailyRequests - candidate.usedToday < cost) return "daily_cap";
  if (cost > def.budget.perRunRequests || cost > context.headroom) return "budget_or_headroom";

  const recent = health.recentOutcomes.slice(0, 5);

  if (recent.length >= 3 && recent.slice(0, 3).every((outcome) => outcome === "blocked")) return "recently_blocked";
  if (recent.length >= 5 && recent.filter((outcome) => outcome !== "ok").length >= 5) return "persistent_failures";

  return null;
}

export function selectRetailers(candidates: readonly SelectionCandidate[], context: SelectionContext): SelectionDecision[] {
  const decisions: SelectionDecision[] = [];
  const eligible: SelectionCandidate[] = [];

  for (const candidate of candidates) {
    const reason = skipReason(candidate, context);

    if (reason) decisions.push({ retailerId: candidate.def.id, role: "SKIP", reason });
    else eligible.push(candidate);
  }

  // Deterministic order: cheaper acquisition first, then registry priority, then id.
  eligible.sort((a, b) => COST_RANK[a.def.budget.costClass] - COST_RANK[b.def.budget.costClass] || a.def.sourcePriority - b.def.sourcePriority || a.def.id.localeCompare(b.def.id));

  let used = 0;

  eligible.forEach((candidate) => {
    if (context.purpose === "evidence") {
      const role: SelectionRole = candidate.def.evidenceEligible && candidate.needsCoverage ? (used === 0 ? "PRIMARY" : "EVIDENCE_ONLY") : "SKIP";

      if (role === "SKIP") decisions.push({ retailerId: candidate.def.id, role, reason: candidate.def.evidenceEligible ? "coverage_not_needed" : "not_evidence_eligible" });
      else if (used >= MAX_RETAILERS_PER_RUN) decisions.push({ retailerId: candidate.def.id, role: "SKIP", reason: "run_limit" });
      else {
        used += 1;
        decisions.push({ retailerId: candidate.def.id, role, reason: "evidence_needed" });
      }

      return;
    }

    if (used >= MAX_RETAILERS_PER_RUN) {
      decisions.push({ retailerId: candidate.def.id, role: candidate.def.evidenceEligible ? "EVIDENCE_ONLY" : "SKIP", reason: "run_limit" });

      return;
    }

    decisions.push({ retailerId: candidate.def.id, role: used === 0 ? "PRIMARY" : "SECONDARY", reason: used === 0 ? "best_ranked" : "next_ranked" });
    used += 1;
  });

  return decisions.sort((a, b) => ({ PRIMARY: 0, SECONDARY: 1, EVIDENCE_ONLY: 2, SKIP: 3 })[a.role] - ({ PRIMARY: 0, SECONDARY: 1, EVIDENCE_ONLY: 2, SKIP: 3 })[b.role] || a.retailerId.localeCompare(b.retailerId));
}
