/**
 * Read model for /admin/discovery. Behind requireAdmin() at the page. Never throws: unavailable tables
 * (migration 0032 not applied) come back as `status: "unavailable"`.
 */

import "server-only";

import { deriveCycle, deriveDiscoveryProof, type CycleStatus, type ProofRow } from "@/discovery/cycle-status";
import { loadClicksByListing, loadPlannedSelection, loadSelectionsSince, loadTargets } from "@/discovery/repository";
import { rankTargets } from "@/discovery/scoring";
import type { DiscoverySelection, RankedTarget } from "@/discovery/types";
import { parseApifyVerificationReport } from "@/shopee/apify-verification-report";
import { supabaseAdmin } from "@/lib/supabase-admin";

export const HISTORY_ROWS_SHOWN = 15;

/** The most recent scheduled run that carried a Shopee verification report (read from import_runs; nothing is modified). */
export interface ScheduledRunSummary {
  runId: string;
  trigger: "scheduled" | "manual";
  status: string;
  startedAt: string;
  /** Keyword the run actually searched, when it consumed a planned selection; null = the configured keyword. */
  keywordUsed: string | null;
  received: number;
  processed: number;
  activated: number;
  rejected: number;
  deferred: number;
  verificationResult: string | null;
  budget: { used: number; limit: number } | null;
}

export interface AutonomousCycle {
  status: CycleStatus;
  proof: ProofRow[];
  lastConsumed: DiscoverySelection | null;
  lastRun: ScheduledRunSummary | null;
}

async function loadLastScheduledRun(history: readonly DiscoverySelection[]): Promise<ScheduledRunSummary | null> {
  try {
    const { data, error } = await supabaseAdmin
      .from("import_runs")
      .select("id, status, started_at, items_received, items_processed, metadata")
      .eq("metadata->>trigger", "scheduled")
      .order("started_at", { ascending: false })
      .limit(10);

    if (error || !data) return null;

    const rows = data as Array<Record<string, unknown>>;
    // The newest scheduled run that is a Shopee run (it carries a verification report); else the newest scheduled run.
    const row = rows.find((candidate) => parseApifyVerificationReport(candidate.metadata) !== null) ?? rows[0];

    if (!row) return null;

    const report = parseApifyVerificationReport(row.metadata);
    const linked = history.find((selection) => selection.importRunId === String(row.id));

    return {
      runId: String(row.id),
      trigger: "scheduled",
      status: String(row.status),
      startedAt: String(row.started_at),
      keywordUsed: linked?.keyword ?? null,
      received: Number(row.items_received ?? 0),
      processed: Number(row.items_processed ?? 0),
      activated: report?.activated ?? 0,
      rejected: report?.counts.weakOrRejected ?? 0,
      deferred: report?.deferred ?? 0,
      verificationResult: report?.result ?? null,
      budget: report?.budget ?? null,
    };
  } catch {
    return null;
  }
}

export type AdminDiscoveryPageData =
  | { status: "unavailable" }
  | {
      status: "ok";
      planned: DiscoverySelection | null;
      /** Every target with its stats and score, enabled ones first (best first), disabled ones last. */
      targets: Array<RankedTarget & { rank: number | null }>;
      history: DiscoverySelection[];
      cycle: AutonomousCycle;
    };

export async function getAdminDiscoveryPageData(now: Date = new Date()): Promise<AdminDiscoveryPageData> {
  const [targets, history, planned] = await Promise.all([loadTargets(), loadSelectionsSince(now), loadPlannedSelection()]);

  if (targets === null || history === null) {
    return { status: "unavailable" };
  }

  const cycleState = deriveCycle(history);
  const lastRun = await loadLastScheduledRun(history);
  const listingIds = [...new Set(history.flatMap((selection) => selection.outcome?.listingIds ?? []))];
  const clicks = await loadClicksByListing(listingIds, now);

  // Rank every target as if enabled (so disabled ones still show their stats), then number only the enabled ones.
  const originals = new Map(targets.map((target) => [target.id, target]));
  const all = rankTargets({ targets: targets.map((target) => ({ ...target, enabled: true })), selections: history, clicksByListing: clicks, now }).map((entry) => ({
    ...entry,
    target: originals.get(entry.target.id) ?? entry.target,
  }));
  let nextRank = 1;
  const rows = [...all.filter((entry) => entry.target.enabled), ...all.filter((entry) => !entry.target.enabled)].map((entry) => ({
    ...entry,
    rank: entry.target.enabled ? nextRank++ : null,
  }));

  return {
    status: "ok",
    planned: planned && planned !== "error" ? planned.selection : null,
    targets: rows,
    history: history.filter((selection) => selection.status !== "superseded").slice(0, HISTORY_ROWS_SHOWN),
    cycle: { status: cycleState.status, proof: deriveDiscoveryProof(history), lastConsumed: cycleState.lastConsumed, lastRun },
  };
}
