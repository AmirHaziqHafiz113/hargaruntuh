/**
 * The two touch points of the scheduled Shopee acquisition with the discovery engine — each exactly ONE
 * Supabase request, both counted by the request meter:
 *
 *   resolveScheduledSelection()  read the planned target before the Apify call
 *   recordScheduledOutcome()     write its outcome after verification (conditional on it still being planned)
 *
 * Keyword precedence (documented in docs/discovery-engine.md too):
 *   1. a manual Run Now / any non-scheduled run          -> APIFY_SEARCH_KEYWORD (unchanged behaviour)
 *   2. a scheduled run with a valid planned target       -> the planned target's keyword
 *   3. otherwise (nothing planned, tables missing, the target disabled/invalid, kill switch)
 *                                                        -> APIFY_SEARCH_KEYWORD
 * The admin "choose next target" override is just a planned selection (mode "manual"), so it needs no special
 * path: it is rule 2, and it applies once because outcome recording consumes it.
 */

import "server-only";

import type { ApifyShopeeVerificationReport } from "@/shopee/apify-verification-report";

import { buildDiscoveryOutcome } from "./learning";
import { normalizeKeyword } from "./keyword";

type Repo = typeof import("./repository");

export interface ResolvedSelection {
  selectionId: string;
  keyword: string;
  category: string;
  mode: string;
}

export function isDiscoveryEngineDisabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.DISCOVERY_ENGINE_DISABLED === "true";
}

export async function resolveScheduledSelection(deps: { repo?: Repo; env?: Record<string, string | undefined> } = {}): Promise<ResolvedSelection | null> {
  if (isDiscoveryEngineDisabled(deps.env)) {
    return null;
  }

  try {
    const repo = deps.repo ?? (await import("./repository"));
    const planned = await repo.loadPlannedSelection();

    if (planned === null || planned === "error" || !planned.targetEnabled) {
      return null;
    }

    const keyword = normalizeKeyword(planned.selection.keyword);

    if (!keyword) {
      console.warn("[discovery] planned keyword failed validation — using the configured keyword instead.");

      return null;
    }

    console.log(`[discovery] scheduled run will search target="${keyword}" category=${planned.selection.category} mode=${planned.selection.mode}`);

    return { selectionId: planned.selection.id, keyword, category: planned.selection.category, mode: planned.selection.mode };
  } catch (error) {
    console.warn("[discovery] resolving the planned target failed — using the configured keyword:", error instanceof Error ? error.message : "unknown error");

    return null;
  }
}

export async function recordScheduledOutcome(
  selection: Pick<ResolvedSelection, "selectionId">,
  result: { persistedListingIds: readonly string[]; report: unknown; importRunId: string },
  deps: { repo?: Repo; now?: Date } = {}
): Promise<boolean> {
  try {
    const repo = deps.repo ?? (await import("./repository"));
    const report = isVerificationReport(result.report) ? result.report : null;
    const outcome = buildDiscoveryOutcome(report, result.persistedListingIds);

    return await repo.consumeSelection(selection.selectionId, { importRunId: result.importRunId, outcome }, deps.now);
  } catch (error) {
    console.warn("[discovery] recording the run outcome failed:", error instanceof Error ? error.message : "unknown error");

    return false;
  }
}

function isVerificationReport(value: unknown): value is ApifyShopeeVerificationReport {
  return value !== null && typeof value === "object" && "counts" in value && "result" in value;
}
