/**
 * Which products deserve fresh market intelligence next — pure policy. Interest raises priority and shortens the TTL;
 * a product whose evidence is still fresh, or that failed recently (back-off), is skipped. No AI is involved.
 */

import { REFRESH } from "./config";

const HOUR_MS = 3_600_000;

export type InterestKind = "active_deal" | "planned_target" | "high_click" | "recently_discovered" | "default";

export interface RefreshCandidate {
  productId: string;
  hasActiveDeal: boolean;
  matchesPlannedTarget: boolean;
  clicks30d: number;
  discoveredAt: string | null;
  lastObservationAt: string | null;
  lastAttemptAt: string | null;
  consecutiveFailures: number;
}

export interface RefreshDecision {
  productId: string;
  due: boolean;
  interest: InterestKind;
  priority: number;
  reason: string;
}

const PRIORITY: Record<InterestKind, number> = { active_deal: 100, planned_target: 80, high_click: 60, recently_discovered: 40, default: 10 };

export function interestOf(candidate: RefreshCandidate, now: Date): InterestKind {
  if (candidate.hasActiveDeal) return "active_deal";
  if (candidate.matchesPlannedTarget) return "planned_target";
  if (candidate.clicks30d >= REFRESH.HIGH_CLICK_THRESHOLD) return "high_click";

  if (candidate.discoveredAt && now.getTime() - Date.parse(candidate.discoveredAt) <= REFRESH.RECENT_DISCOVERY_DAYS * 24 * HOUR_MS) {
    return "recently_discovered";
  }

  return "default";
}

export function decideRefresh(candidate: RefreshCandidate, now: Date): RefreshDecision {
  const interest = interestOf(candidate, now);
  const base = { productId: candidate.productId, interest };

  if (candidate.lastAttemptAt && candidate.consecutiveFailures > 0) {
    const index = Math.min(candidate.consecutiveFailures, REFRESH.FAILURE_BACKOFF_HOURS.length) - 1;
    const waitMs = REFRESH.FAILURE_BACKOFF_HOURS[index] * HOUR_MS;

    if (now.getTime() - Date.parse(candidate.lastAttemptAt) < waitMs) {
      return { ...base, due: false, priority: 0, reason: "backing off after recent failures" };
    }
  }

  const ttlMs = REFRESH.TTL_HOURS[interest] * HOUR_MS;
  const lastGoodMs = candidate.lastObservationAt ? Date.parse(candidate.lastObservationAt) : null;

  if (lastGoodMs !== null && Number.isFinite(lastGoodMs) && now.getTime() - lastGoodMs < ttlMs) {
    return { ...base, due: false, priority: 0, reason: "evidence still fresh" };
  }

  // Staler = more urgent within the same interest class; never-observed products come first.
  const staleHours = lastGoodMs === null ? 24 * 30 : Math.min(24 * 30, (now.getTime() - lastGoodMs) / HOUR_MS);

  return { ...base, due: true, priority: PRIORITY[interest] + Math.min(30, staleHours / 24), reason: lastGoodMs === null ? "no observations yet" : "observations stale" };
}

export function chooseRefreshCandidates(candidates: readonly RefreshCandidate[], now: Date, limit: number): RefreshDecision[] {
  return candidates
    .map((candidate) => decideRefresh(candidate, now))
    .filter((decision) => decision.due)
    .sort((a, b) => b.priority - a.priority || a.productId.localeCompare(b.productId))
    .slice(0, limit);
}
