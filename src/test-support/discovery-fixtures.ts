import type { DiscoveryOutcome, DiscoverySelection, DiscoveryTarget } from "@/discovery/types";

export const NOW = new Date("2026-10-15T00:00:00.000Z");
const DAY_MS = 86_400_000;

export function daysAgo(days: number, from: Date = NOW): string {
  return new Date(from.getTime() - days * DAY_MS).toISOString();
}

export function target(keyword: string, category: string, overrides: Partial<DiscoveryTarget> = {}): DiscoveryTarget {
  return {
    id: `t-${keyword.replace(/\s+/g, "-")}`,
    keyword,
    category,
    enabled: true,
    priority: 50,
    explorationWeight: 1,
    source: "seed",
    createdAt: daysAgo(100),
    updatedAt: daysAgo(100),
    ...overrides,
  };
}

export function outcome(overrides: Partial<DiscoveryOutcome> = {}): DiscoveryOutcome {
  return {
    kind: "evaluated",
    result: "weak_or_rejected",
    persisted: 1,
    eligible: 1,
    verified: 1,
    activated: 0,
    weakOrRejected: 1,
    insufficientMarketEvidence: 0,
    operational: 0,
    listingIds: [],
    dealScores: [],
    ...overrides,
  };
}

let counter = 0;

export function consumed(t: DiscoveryTarget, ageDays: number, o: DiscoveryOutcome | null = outcome()): DiscoverySelection {
  counter += 1;

  return {
    id: `s-${counter}`,
    targetId: t.id,
    keyword: t.keyword,
    category: t.category,
    status: "consumed",
    mode: "deterministic",
    reason: null,
    strategy: null,
    deterministicScore: null,
    ranking: [],
    plannedAt: daysAgo(ageDays),
    consumedAt: daysAgo(ageDays),
    importRunId: `run-${counter}`,
    outcome: o,
  };
}

export const ACTIVATED = outcome({ result: "activated", activated: 1, weakOrRejected: 0, listingIds: ["l-act"], dealScores: [85] });
export const EMPTY = outcome({ result: "no_candidates", persisted: 0, eligible: 0, verified: 0, weakOrRejected: 0 });
export const NO_EVIDENCE = outcome({ result: "insufficient_market_evidence", weakOrRejected: 0, insufficientMarketEvidence: 1 });
export const OPERATIONAL = outcome({ kind: "operational", result: "deferred_budget", verified: 0, weakOrRejected: 0, operational: 1 });
