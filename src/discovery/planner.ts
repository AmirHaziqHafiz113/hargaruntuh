/**
 * Plans the NEXT scheduled discovery target. Runs from the ordinary cron tick — never inside the Shopee
 * acquisition invocation — so the deliberately tight Workers Free envelope of that run is untouched:
 *
 *   outcome of run N is recorded -> (a later tick) rank targets -> optionally ask DeepSeek -> store ONE planned
 *   selection -> the scheduled run N+1 reads it (one request).
 *
 * Flow:  already planned? stop  ->  ensure targets exist  ->  load history/clicks/deal scores  ->
 *        rank deterministically  ->  AI picks among the top few (if allowed)  ->  validate  ->
 *        else the deterministic leader  ->  insert (the unique partial index keeps it to one planned row).
 *
 * The planner can only choose from ENABLED targets; AI can only choose among the ranked candidates. It never
 * touches deals, listings, prices or verification.
 */

import "server-only";

import { AI_SELECTION } from "./config";
import { selectTargetWithAi, type AiSelectionResult, type AiSelectorDeps } from "./ai-selector";
import { rankTargets } from "./scoring";
import type { DiscoverySelection, DiscoveryTarget, RankedTarget, RankingSnapshotEntry } from "./types";

type Repo = typeof import("./repository");

export interface PlannerDeps {
  repo?: Repo;
  /** Whether the caller can afford the AI call (budget/envelope headroom). Default: yes. */
  canUseAi?: () => boolean;
  ai?: (candidates: readonly RankedTarget[], recent: ReadonlyArray<{ keyword: string; category: string }>) => Promise<AiSelectionResult>;
  aiDeps?: AiSelectorDeps;
}

export type PlanResult =
  | { status: "planned"; mode: "ai" | "deterministic"; keyword: string; category: string; aiFailure?: string }
  | { status: "already_planned" }
  | { status: "replanned_after_disable"; mode: "ai" | "deterministic"; keyword: string }
  | { status: "no_targets" }
  | { status: "unavailable" };

const RANKING_SNAPSHOT_SIZE = 10;

function snapshot(ranked: readonly RankedTarget[]): RankingSnapshotEntry[] {
  return ranked.slice(0, RANKING_SNAPSHOT_SIZE).map((entry) => ({
    targetId: entry.target.id,
    keyword: entry.target.keyword,
    category: entry.target.category,
    score: Math.round(entry.score * 100) / 100,
  }));
}

function enrichWithDealScores(selections: DiscoverySelection[], scores: ReadonlyMap<string, number>): DiscoverySelection[] {
  return selections.map((selection) => {
    const outcome = selection.outcome;

    if (!outcome || outcome.activated === 0 || outcome.dealScores.length > 0) {
      return selection;
    }

    const found = outcome.listingIds.map((id) => scores.get(id)).filter((score): score is number => score !== undefined);

    return found.length > 0 ? { ...selection, outcome: { ...outcome, dealScores: found } } : selection;
  });
}

export async function planNextDiscoveryTarget(now: Date = new Date(), deps: PlannerDeps = {}): Promise<PlanResult> {
  const repo = deps.repo ?? (await import("./repository"));

  const planned = await repo.loadPlannedSelection();

  if (planned === "error") {
    return { status: "unavailable" };
  }

  let replanned = false;

  if (planned) {
    if (planned.targetEnabled) {
      return { status: "already_planned" };
    }

    // The planned target was disabled after it was planned: retire it and plan again.
    if (!(await repo.supersedePlanned())) {
      return { status: "unavailable" };
    }

    replanned = true;
  }

  let targets: DiscoveryTarget[] | null = await repo.loadTargets();

  if (targets === null) {
    return { status: "unavailable" };
  }

  if (targets.length === 0) {
    await repo.seedTargets();
    targets = await repo.loadTargets();

    if (!targets || targets.length === 0) {
      return { status: "no_targets" };
    }
  }

  const history = await repo.loadSelectionsSince(now);

  if (history === null) {
    return { status: "unavailable" };
  }

  const listingIds = [...new Set(history.flatMap((selection) => selection.outcome?.listingIds ?? []))];
  const activatedListingIds = [...new Set(history.flatMap((selection) => (selection.outcome && selection.outcome.activated > 0 ? selection.outcome.listingIds : [])))];
  const [clicks, dealScores] = await Promise.all([repo.loadClicksByListing(listingIds, now), repo.loadDealScores(activatedListingIds)]);

  const selections = enrichWithDealScores(history, dealScores);
  const ranked = rankTargets({ targets, selections, clicksByListing: clicks, now });

  if (ranked.length === 0) {
    return { status: "no_targets" };
  }

  const candidates = ranked.slice(0, AI_SELECTION.CANDIDATE_COUNT);
  const recent = [...selections]
    .filter((selection) => selection.status !== "superseded")
    .sort((a, b) => Date.parse(b.plannedAt) - Date.parse(a.plannedAt))
    .map((selection) => ({ keyword: selection.keyword, category: selection.category }));

  let chosen: RankedTarget = candidates[0];
  let mode: "ai" | "deterministic" = "deterministic";
  let reason = `Highest deterministic discovery score (${chosen.score.toFixed(1)}).`;
  let strategy: "performance" | "exploration" | "opportunity" | null = null;
  let aiFailure: string | undefined;

  if ((deps.canUseAi ?? (() => true))()) {
    const ai = await (deps.ai ?? ((c, r) => selectTargetWithAi(c, r, deps.aiDeps)))(candidates, recent);

    if (ai.ok) {
      const picked = candidates.find((candidate) => candidate.target.id === ai.targetId);

      // Defence in depth: selectTargetWithAi already validated the id; never trust a caller-supplied `ai` blindly.
      if (picked) {
        chosen = picked;
        mode = "ai";
        reason = ai.reason;
        strategy = ai.strategy;
      } else {
        aiFailure = "unknown_target";
      }
    } else {
      aiFailure = ai.failure;
    }
  } else {
    aiFailure = "ai_not_available";
  }

  if (aiFailure) {
    reason = `${reason} (AI selection unavailable: ${aiFailure}.)`;
  }

  const result = await repo.insertPlannedSelection({
    targetId: chosen.target.id,
    keyword: chosen.target.keyword,
    category: chosen.target.category,
    mode,
    reason,
    strategy,
    deterministicScore: Math.round(chosen.score * 100) / 100,
    ranking: snapshot(ranked),
  });

  if (result === "conflict") {
    return { status: "already_planned" };
  }

  if (result === "error") {
    return { status: "unavailable" };
  }

  console.log(`[discovery] planned next target keyword="${chosen.target.keyword}" category=${chosen.target.category} mode=${mode}${aiFailure ? ` aiFailure=${aiFailure}` : ""}`);

  return replanned
    ? { status: "replanned_after_disable", mode, keyword: chosen.target.keyword }
    : { status: "planned", mode, keyword: chosen.target.keyword, category: chosen.target.category, ...(aiFailure ? { aiFailure } : {}) };
}
