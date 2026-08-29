/**
 * Pure queue-order/priority + rate-limit logic for automatic social
 * candidate generation (task section 7). No database — queue-service.ts
 * counts existing rows and hands the counts here.
 *
 * Deliberately NOT an elaborate optimizer (task's own instruction): no
 * per-platform independent budgets, no duplicate-category spacing, no
 * time-of-day awareness. Two things only —
 *   1. rankQueueCandidates: which of THIS evaluation pass's newly-activated,
 *      policy-eligible deals gets first claim on the remaining budget.
 *   2. remainingAutoSocialBudget / isAutoSocialBudgetExhausted: how much
 *      budget is left given how many automated candidates already exist in
 *      the last hour/day.
 *
 * Admin approval remains required regardless of any of this (task's own
 * "do not bypass review") — this module only decides whether a
 * pending_review candidate gets CREATED at all, never whether it gets
 * approved/scheduled/published.
 */

import { AUTO_SOCIAL_SCHEDULING_CONFIG } from "./config";

export interface QueueCandidateInput {
  dealId: string;
  score: number;
  discountPercent: number | null;
  savingsAmount: number | null;
}

/**
 * Highest score first; ties broken by higher ringgit savings, then by
 * dealId for full determinism (two deals can genuinely tie on both score
 * and savings). A stable, explainable order — "the best deals get queued
 * first when there are more eligible deals than remaining budget" — not a
 * scored/weighted optimizer.
 */
export function rankQueueCandidates(candidates: readonly QueueCandidateInput[]): QueueCandidateInput[] {
  return [...candidates].sort((a, b) => {
    const scoreDiff = b.score - a.score;

    if (scoreDiff !== 0) {
      return scoreDiff;
    }

    const savingsDiff = (b.savingsAmount ?? 0) - (a.savingsAmount ?? 0);

    if (savingsDiff !== 0) {
      return savingsDiff;
    }

    return a.dealId.localeCompare(b.dealId);
  });
}

export interface AutoSocialRateLimitState {
  /** Count of `generation_source = 'automated'` social_posts rows created within the last rolling hour. */
  createdLastHour: number;
  /** Count of `generation_source = 'automated'` social_posts rows created within the last rolling day. */
  createdLastDay: number;
}

/** How many more automated candidates may be created right now, given `state` — the smaller of the two remaining budgets, never negative. */
export function remainingAutoSocialBudget(
  state: AutoSocialRateLimitState,
  config = AUTO_SOCIAL_SCHEDULING_CONFIG
): number {
  const hourlyRemaining = Math.max(0, config.maxAutomatedCandidatesPerHour - state.createdLastHour);
  const dailyRemaining = Math.max(0, config.maxAutomatedCandidatesPerDay - state.createdLastDay);

  return Math.min(hourlyRemaining, dailyRemaining);
}

export function isAutoSocialBudgetExhausted(
  state: AutoSocialRateLimitState,
  config = AUTO_SOCIAL_SCHEDULING_CONFIG
): boolean {
  return remainingAutoSocialBudget(state, config) <= 0;
}
