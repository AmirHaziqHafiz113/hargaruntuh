/**
 * Admin-facing watch-target CRUD (Part D) — READ (list active watch
 * targets for a source), DISABLE ("Stop Watching"), and REACTIVATE.
 *
 * No migration needed: `discovered_pages.page_type` already IS the
 * schema's representation of "is this page being watched" — a `'sale'`
 * row is watched (due-watch-targets.ts's own query gates on exactly this),
 * anything else is not. `check-deal-watch-page.ts`'s own "not_watchable"
 * flow already demotes a page to `page_type='other'` when it stops
 * structurally looking like a hub — this module reuses the SAME
 * representation for an admin-initiated "stop watching," and
 * `upsertManualWatchUrl` (register-watch-url.ts's own persistence
 * function) for "reactivate," which already resets `watch_fingerprint`/
 * `watch_last_changed_at` to null — a clean re-baseline on the next check,
 * exactly what Part C's "reset/re-baseline relevant watch state if
 * needed" asks for.
 *
 * The `discovered_pages` ROW is never deleted by anything here — disabling
 * only changes `page_type`, preserving the row's full discovery/watch
 * history.
 */

import "server-only";

import { getDiscoveredPages, upsertManualWatchUrl, type DiscoveredPageRow } from "@/ingestion/adapters/web-crawl/discovery/repository";
import { supabaseAdmin } from "@/lib/supabase-admin";

const WATCH_TARGETS_PAGE_SIZE = 100;

export type ListWatchTargetsResult = { status: "ok"; targets: DiscoveredPageRow[] } | { status: "error" };

/** Every CURRENTLY active (`page_type='sale'`) watch target for one source — the READ side of watch-target CRUD. */
export async function listWatchTargets(dataSourceId: string): Promise<ListWatchTargetsResult> {
  const result = await getDiscoveredPages({ dataSourceId, page: 1, pageSize: WATCH_TARGETS_PAGE_SIZE, pageType: "sale" });

  if (result.status !== "ok") {
    return { status: "error" };
  }

  return { status: "ok", targets: result.pages };
}

export type WatchTargetMutationResult = { status: "ok" } | { status: "not_found" } | { status: "error" };

interface OwnedPageRow {
  id: string;
  url: string;
  normalized_url: string;
}

async function loadOwnedPage(dataSourceId: string, pageId: string): Promise<OwnedPageRow | null> {
  const { data, error } = await supabaseAdmin
    .from("discovered_pages")
    .select("id, url, normalized_url")
    .eq("id", pageId)
    .eq("data_source_id", dataSourceId)
    .maybeSingle();

  if (error) {
    console.error("[watcher] watch-target lookup failed:", error.message);

    return null;
  }

  return (data as OwnedPageRow | null) ?? null;
}

/** "Stop Watching" — never deletes the row or its discovery/price-change history, only demotes page_type so the watcher's due-target query stops selecting it. */
export async function disableWatchTarget(dataSourceId: string, pageId: string): Promise<WatchTargetMutationResult> {
  const page = await loadOwnedPage(dataSourceId, pageId);

  if (!page) {
    return { status: "not_found" };
  }

  const { error } = await supabaseAdmin
    .from("discovered_pages")
    .update({
      page_type: "other",
      page_type_reason: "Manually disabled by admin (Stop Watching).",
      updated_at: new Date().toISOString(),
    })
    .eq("id", pageId);

  if (error) {
    console.error("[watcher] disableWatchTarget failed:", error.message);

    return { status: "error" };
  }

  return { status: "ok" };
}

/** Reactivate — reuses upsertManualWatchUrl verbatim, so a re-enabled target gets the exact same clean fingerprint re-baseline "Add Watch URL" already produces. */
export async function reactivateWatchTarget(dataSourceId: string, pageId: string): Promise<WatchTargetMutationResult> {
  const page = await loadOwnedPage(dataSourceId, pageId);

  if (!page) {
    return { status: "not_found" };
  }

  const outcome = await upsertManualWatchUrl({ dataSourceId, rawUrl: page.url, normalizedUrl: page.normalized_url });

  if (outcome.status !== "ok") {
    return { status: "error" };
  }

  return { status: "ok" };
}
