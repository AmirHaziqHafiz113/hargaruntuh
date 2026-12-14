/**
 * The CONTROLLED interface for outside intelligence (a future Hermes/Tencent market-intelligence agent, or any
 * analyst tooling) to influence discovery. It is deliberately narrow:
 *
 *   - it can propose a target (keyword + category + priority) or a priority change for an existing one;
 *   - every proposal passes the same keyword/category validation as admin input (keyword.ts);
 *   - a proposal can never write selections, outcomes, deals or listings, and can never name an arbitrary
 *     search at run time — it only edits the allowed pool the planner/AI already choose from;
 *   - new targets arrive with source "intelligence" and a bounded priority, so selection rules (exploration,
 *     cooldown, diversity, failure penalties) still decide whether and when they are ever searched.
 *
 * Nothing calls this yet; it exists so integrating an agent later needs no direct table access.
 */

import "server-only";

import { normalizeCategory, normalizeKeyword } from "./keyword";

type Repo = typeof import("./repository");

/** An intelligence source may never push a target above this priority by itself. */
export const MAX_RECOMMENDED_PRIORITY = 70;

export interface TargetRecommendation {
  keyword: unknown;
  category: unknown;
  /** 0..100 suggestion; clamped to MAX_RECOMMENDED_PRIORITY. */
  priority?: unknown;
}

export type RecommendationResult = "added" | "reprioritised" | "invalid" | "error";

export async function applyTargetRecommendation(recommendation: TargetRecommendation, deps: { repo?: Repo } = {}): Promise<RecommendationResult> {
  const keyword = normalizeKeyword(recommendation.keyword);
  const category = normalizeCategory(recommendation.category);
  const rawPriority = typeof recommendation.priority === "number" && Number.isFinite(recommendation.priority) ? recommendation.priority : 50;

  if (!keyword || !category) {
    return "invalid";
  }

  const priority = Math.min(MAX_RECOMMENDED_PRIORITY, Math.max(0, Math.round(rawPriority)));
  const repo = deps.repo ?? (await import("./repository"));
  const added = await repo.addTarget({ keyword, category, priority, source: "intelligence" });

  if (added === "added") return "added";
  if (added !== "exists") return added === "invalid" ? "invalid" : "error";

  // An existing target keeps its source and enable switch; only its priority may move, and only within the cap.
  const existing = (await repo.loadTargets())?.find((target) => target.keyword === keyword);

  if (!existing) return "error";

  return (await repo.updateTarget(existing.id, { priority: Math.min(priority, MAX_RECOMMENDED_PRIORITY) })) ? "reprioritised" : "error";
}
