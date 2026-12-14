/**
 * Database access for the Smart Discovery Engine (supabaseAdmin only). Every function degrades to a safe value
 * on failure — discovery is advisory: when its tables are missing (migration 0032 not applied) or the database
 * hiccups, scheduled runs simply fall back to APIFY_SEARCH_KEYWORD and the planner skips quietly.
 */

import "server-only";

import { supabaseAdmin } from "@/lib/supabase-admin";

import { SCORING } from "./config";
import { normalizeCategory, normalizeKeyword } from "./keyword";
import { SEED_TARGETS } from "./target-pool";
import type {
  AiStrategy,
  DiscoveryOutcome,
  DiscoverySelection,
  DiscoveryTarget,
  RankingSnapshotEntry,
  SelectionMode,
  SelectionStatus,
  TargetSource,
} from "./types";

const DAY_MS = 86_400_000;
const MAX_SELECTION_ROWS = 400;
const MAX_LISTING_IDS_PER_QUERY = 200;

type Row = Record<string, unknown>;

function warn(message: string, error: unknown): void {
  const detail = error && typeof error === "object" && "message" in error ? String((error as { message: unknown }).message) : "unknown error";

  console.warn(`[discovery] ${message}: ${detail}`);
}

export function toTarget(row: Row): DiscoveryTarget {
  return {
    id: String(row.id),
    keyword: String(row.keyword),
    category: String(row.category),
    enabled: row.enabled !== false,
    priority: Number(row.priority ?? 50),
    explorationWeight: Number(row.exploration_weight ?? 1),
    source: (row.source as TargetSource) ?? "seed",
    createdAt: String(row.created_at ?? ""),
    updatedAt: String(row.updated_at ?? ""),
  };
}

export function toSelection(row: Row): DiscoverySelection {
  return {
    id: String(row.id),
    targetId: typeof row.target_id === "string" ? row.target_id : null,
    keyword: String(row.keyword),
    category: String(row.category),
    status: row.status as SelectionStatus,
    mode: row.selection_mode as SelectionMode,
    reason: typeof row.reason === "string" ? row.reason : null,
    strategy: (row.strategy as AiStrategy | null) ?? null,
    deterministicScore: row.deterministic_score === null || row.deterministic_score === undefined ? null : Number(row.deterministic_score),
    ranking: Array.isArray(row.ranking) ? (row.ranking as RankingSnapshotEntry[]) : [],
    plannedAt: String(row.planned_at ?? ""),
    consumedAt: typeof row.consumed_at === "string" ? row.consumed_at : null,
    importRunId: typeof row.import_run_id === "string" ? row.import_run_id : null,
    outcome: row.outcome && typeof row.outcome === "object" ? (row.outcome as DiscoveryOutcome) : null,
  };
}

export async function loadTargets(): Promise<DiscoveryTarget[] | null> {
  try {
    const { data, error } = await supabaseAdmin.from("discovery_targets").select("*").order("keyword", { ascending: true }).limit(500);

    if (error) {
      warn("target load failed", error);

      return null;
    }

    return ((data ?? []) as Row[]).map(toTarget);
  } catch (error) {
    warn("target load threw", error);

    return null;
  }
}

/** Inserts any missing seed target (idempotent via the unique lower(keyword) index). Used only when the table is empty. */
export async function seedTargets(): Promise<boolean> {
  try {
    const { error } = await supabaseAdmin
      .from("discovery_targets")
      .upsert(SEED_TARGETS.map((target) => ({ keyword: target.keyword, category: target.category })), { onConflict: "keyword", ignoreDuplicates: true });

    return !error;
  } catch {
    return false;
  }
}

export async function loadSelectionsSince(now: Date): Promise<DiscoverySelection[] | null> {
  try {
    const since = new Date(now.getTime() - SCORING.HISTORY_DAYS * DAY_MS).toISOString();
    const { data, error } = await supabaseAdmin
      .from("discovery_selections")
      .select("*")
      .gte("planned_at", since)
      .order("planned_at", { ascending: false })
      .limit(MAX_SELECTION_ROWS);

    if (error) {
      warn("selection history load failed", error);

      return null;
    }

    return ((data ?? []) as Row[]).map(toSelection);
  } catch (error) {
    warn("selection history load threw", error);

    return null;
  }
}

export interface PlannedSelection {
  selection: DiscoverySelection;
  /** False only when the target exists and has since been disabled. */
  targetEnabled: boolean;
}

/** The single planned selection (one read — this is the request the scheduled acquisition spends). */
export async function loadPlannedSelection(): Promise<PlannedSelection | null | "error"> {
  try {
    const { data, error } = await supabaseAdmin
      .from("discovery_selections")
      .select("*, target:discovery_targets ( enabled )")
      .eq("status", "planned")
      .limit(1)
      .maybeSingle();

    if (error) {
      warn("planned selection load failed", error);

      return "error";
    }

    if (!data) {
      return null;
    }

    const row = data as Row;
    const target = row.target as { enabled?: boolean } | null | undefined;

    return { selection: toSelection(row), targetEnabled: target?.enabled !== false };
  } catch (error) {
    warn("planned selection load threw", error);

    return "error";
  }
}

/** Capped-per-listing click totals inside the click window, for the listings discovery outcomes recorded. */
export async function loadClicksByListing(listingIds: readonly string[], now: Date): Promise<Map<string, number>> {
  const clicks = new Map<string, number>();

  if (listingIds.length === 0) {
    return clicks;
  }

  try {
    const since = new Date(now.getTime() - SCORING.CLICK_WINDOW_DAYS * DAY_MS).toISOString();
    const { data, error } = await supabaseAdmin
      .from("affiliate_clicks")
      .select("listing_id")
      .in("listing_id", listingIds.slice(0, MAX_LISTING_IDS_PER_QUERY))
      .gte("clicked_at", since)
      .limit(5000);

    if (error) {
      warn("click load failed", error);

      return clicks;
    }

    for (const row of (data ?? []) as Row[]) {
      const id = String(row.listing_id);

      clicks.set(id, (clicks.get(id) ?? 0) + 1);
    }
  } catch (error) {
    warn("click load threw", error);
  }

  return clicks;
}

/** Highest deal score per listing, for outcomes that activated a deal. */
export async function loadDealScores(listingIds: readonly string[]): Promise<Map<string, number>> {
  const scores = new Map<string, number>();

  if (listingIds.length === 0) {
    return scores;
  }

  try {
    const { data, error } = await supabaseAdmin.from("deals").select("listing_id, score").in("listing_id", listingIds.slice(0, MAX_LISTING_IDS_PER_QUERY)).limit(1000);

    if (error) {
      warn("deal score load failed", error);

      return scores;
    }

    for (const row of (data ?? []) as Row[]) {
      const id = String(row.listing_id);
      const score = Number(row.score);

      if (Number.isFinite(score)) {
        scores.set(id, Math.max(scores.get(id) ?? 0, score));
      }
    }
  } catch (error) {
    warn("deal score load threw", error);
  }

  return scores;
}

export interface NewSelection {
  targetId: string | null;
  keyword: string;
  category: string;
  mode: SelectionMode;
  reason: string;
  strategy: AiStrategy | null;
  deterministicScore: number | null;
  ranking: RankingSnapshotEntry[];
}

/** "conflict" = another planner/override already holds the single planned slot. */
export async function insertPlannedSelection(selection: NewSelection): Promise<"inserted" | "conflict" | "error"> {
  try {
    const { error } = await supabaseAdmin.from("discovery_selections").insert({
      target_id: selection.targetId,
      keyword: selection.keyword,
      category: selection.category,
      status: "planned",
      selection_mode: selection.mode,
      reason: selection.reason,
      strategy: selection.strategy,
      deterministic_score: selection.deterministicScore,
      ranking: selection.ranking,
      planned_at: new Date().toISOString(),
    });

    if (!error) {
      return "inserted";
    }

    if ((error as { code?: string }).code === "23505") {
      return "conflict";
    }

    warn("planned selection insert failed", error);

    return "error";
  } catch (error) {
    warn("planned selection insert threw", error);

    return "error";
  }
}

/** Retires whatever is planned (admin override, a disabled target). Never deletes — history stays. */
export async function supersedePlanned(onlyTargetId?: string): Promise<boolean> {
  try {
    let query = supabaseAdmin.from("discovery_selections").update({ status: "superseded" }).eq("status", "planned");

    if (onlyTargetId) {
      query = query.eq("target_id", onlyTargetId);
    }

    const { error } = await query;

    return !error;
  } catch {
    return false;
  }
}

/** Conditional on still being `planned`: a second finisher (or a superseded row) safely matches nothing. */
export async function consumeSelection(selectionId: string, update: { importRunId: string; outcome: DiscoveryOutcome }, now: Date = new Date()): Promise<boolean> {
  try {
    const { data, error } = await supabaseAdmin
      .from("discovery_selections")
      .update({ status: "consumed", consumed_at: now.toISOString(), import_run_id: update.importRunId, outcome: update.outcome })
      .eq("id", selectionId)
      .eq("status", "planned")
      .select("id");

    if (error) {
      warn("selection outcome update failed", error);

      return false;
    }

    return (data ?? []).length > 0;
  } catch (error) {
    warn("selection outcome update threw", error);

    return false;
  }
}

export async function updateTarget(id: string, patch: { enabled?: boolean; priority?: number; explorationWeight?: number }): Promise<boolean> {
  try {
    const update: Row = { updated_at: new Date().toISOString() };

    if (patch.enabled !== undefined) update.enabled = patch.enabled;
    if (patch.priority !== undefined) update.priority = patch.priority;
    if (patch.explorationWeight !== undefined) update.exploration_weight = patch.explorationWeight;

    const { data, error } = await supabaseAdmin.from("discovery_targets").update(update).eq("id", id).select("id");

    return !error && (data ?? []).length > 0;
  } catch {
    return false;
  }
}

export async function loadTargetById(id: string): Promise<DiscoveryTarget | null> {
  try {
    const { data, error } = await supabaseAdmin.from("discovery_targets").select("*").eq("id", id).maybeSingle();

    return error || !data ? null : toTarget(data as Row);
  } catch {
    return null;
  }
}

/** Adds (or leaves alone, on a keyword clash) one target — the ONLY write path for new targets, so keyword/category are validated here. */
export async function addTarget(input: { keyword: unknown; category: unknown; priority?: number; source: TargetSource }): Promise<"added" | "exists" | "invalid" | "error"> {
  const keyword = normalizeKeyword(input.keyword);
  const category = normalizeCategory(input.category);

  if (!keyword || !category) {
    return "invalid";
  }

  try {
    const { error } = await supabaseAdmin
      .from("discovery_targets")
      .insert({ keyword, category, priority: Math.min(100, Math.max(0, Math.round(input.priority ?? 50))), source: input.source });

    if (!error) return "added";

    return (error as { code?: string }).code === "23505" ? "exists" : "error";
  } catch {
    return "error";
  }
}
