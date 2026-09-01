/**
 * Automatic self-healing for a stuck web-crawl import — the production
 * incident this whole feature exists for: a Cloudflare Cron Trigger
 * invocation collecting a retailer's product pages sequentially exceeded
 * the platform's wall-clock limit, was killed mid-fetch, and left
 * `import_runs` stuck at `status = 'running'` forever (the recurring
 * 5-minute cron itself kept firing normally — nothing about this required
 * a broken scheduler, just one long-running invocation).
 *
 * Resumable chunked collection (see
 * src/ingestion/adapters/web-crawl/configuration.ts's MAX_WEBSITE_PAGES_PER_CHUNK
 * doc) already fixes this GOING FORWARD — one Worker invocation only ever
 * attempts a few pages before returning the row to `queued`. This module
 * fixes the case where a run is STILL abandoned mid-chunk (a genuine crash,
 * not merely reaching the end of a chunk): every scheduler tick, before
 * claiming new/resumable requests, it finds any `running` web-crawl import
 * whose heartbeat has gone stale (reusing isStaleImportRun — the exact same
 * pure staleness rule the admin "Recover Stuck Run" action already uses,
 * unmodified) and returns it to `queued`, progress metadata UNTOUCHED —
 * exactly recoverStuckRun()'s own resumable branch, just triggered
 * automatically here rather than requiring a super_admin to notice and
 * click a button.
 *
 * Deliberately narrow: only ever touches `running` rows whose OWN source is
 * `web-crawl` — a stale Shopee/fixture run is NOT touched here at all (that
 * remains the existing, unchanged, admin-triggered recovery path, which
 * still defaults to `cancelled` for those sources).
 */

import "server-only";

import { isStaleImportRun } from "@/operations/imports/stale";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { recordOperationalEvent } from "@/operations/monitoring/record-event";
import { WEB_CRAWL_SOURCE_TYPE } from "@/operations/retailers/types";

import { MAX_SOURCES_PER_INVOCATION } from "./config";

interface StaleCandidateRow {
  id: string;
  data_source_id: string;
  started_at: string;
  heartbeat_at: string | null;
}

/** Bounded, same cap as every other per-tick scheduler query in this codebase — a stuck run is rare, this is never meant to scan the whole table. */
async function loadRunningWebCrawlCandidates(): Promise<StaleCandidateRow[] | null> {
  try {
    const { data, error } = await supabaseAdmin
      .from("import_runs")
      .select("id, data_source_id, started_at, heartbeat_at, data_source:data_sources!inner ( source_type )")
      .eq("status", "running")
      .eq("data_source.source_type", WEB_CRAWL_SOURCE_TYPE)
      .order("started_at", { ascending: true })
      .limit(MAX_SOURCES_PER_INVOCATION);

    if (error) {
      console.error("[scheduler] stale website run query failed:", error.message);

      return null;
    }

    return (data ?? []) as unknown as StaleCandidateRow[];
  } catch (error) {
    console.error("[scheduler] stale website run query threw:", error);

    return null;
  }
}

/**
 * The SAME optimistic-concurrency guard recoverStuckRun() (recovery.ts)
 * uses: conditional on status AND heartbeat_at still matching exactly what
 * was just read, so a worker that writes a fresh heartbeat in the gap
 * safely loses this race rather than being silently overwritten.
 */
async function recoverOneStaleRun(row: StaleCandidateRow): Promise<boolean> {
  try {
    let query = supabaseAdmin
      .from("import_runs")
      .update({ status: "queued", completed_at: null })
      .eq("id", row.id)
      .eq("status", "running");

    query = row.heartbeat_at === null ? query.is("heartbeat_at", null) : query.eq("heartbeat_at", row.heartbeat_at);

    const { data, error } = await query.select("id");

    if (error) {
      console.error("[scheduler] stale website run recovery update failed:", error.message);

      return false;
    }

    return (data ?? []).length > 0;
  } catch (error) {
    console.error("[scheduler] stale website run recovery update threw:", error);

    return false;
  }
}

export interface RecoverStaleWebsiteRunsSummary {
  checked: number;
  recovered: number;
}

export type RecoverStaleWebsiteRunsResult = { status: "ok"; summary: RecoverStaleWebsiteRunsSummary } | { status: "error" };

/**
 * Never throws — every failure mode (the query, one row's update) degrades
 * to "skip, try again next tick", matching every other best-effort
 * scheduler pass in this codebase.
 */
export async function recoverStaleWebsiteRuns(now: Date = new Date()): Promise<RecoverStaleWebsiteRunsResult> {
  const candidates = await loadRunningWebCrawlCandidates();

  if (candidates === null) {
    return { status: "error" };
  }

  let recovered = 0;

  for (const candidate of candidates) {
    const isStale = isStaleImportRun({ status: "running", startedAt: candidate.started_at, heartbeatAt: candidate.heartbeat_at }, now);

    if (!isStale) {
      continue;
    }

    const wasRecovered = await recoverOneStaleRun(candidate);

    if (!wasRecovered) {
      continue;
    }

    recovered += 1;

    // "always" strategy (dedup-policy.ts) — a genuinely rare, meaningful
    // self-healing action, never routine tick noise.
    await recordOperationalEvent({
      eventType: "source_recovered",
      sourceId: candidate.data_source_id,
      importRunId: candidate.id,
      summary: "Stuck website import automatically recovered — resumes from its saved progress on the next scheduler tick.",
    });
  }

  return { status: "ok", summary: { checked: candidates.length, recovered } };
}
