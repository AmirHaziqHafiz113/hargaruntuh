/**
 * Retailer UPDATE — Part C of the Admin CRUD reliability task. Edits the
 * safe, admin-owned subset of a `web-crawl` `data_sources` row: display
 * name, root URL, and active/inactive. Deliberately does NOT touch
 * `schedule_*` columns (a separate, super-admin-only concern already owned
 * by src/lib/admin/imports/schedule-actions.ts) or `marketplace_id`.
 *
 * Root-URL change safety: normalized/validated with the EXACT SAME
 * safety rules as onboarding (normalizeRootUrl — SSRF/private-IP/
 * credential rejection). Nothing in `discovered_pages` (or any downstream
 * table) is ever deleted here — history is preserved unconditionally. When
 * the root path narrows (e.g. `https://x.com/` -> `https://x.com/my/`),
 * any EXISTING `page_type='sale'` watch target whose URL falls outside the
 * new scope is demoted to `page_type='other'` (the same mechanism
 * check-deal-watch-page.ts's own "not_watchable" auto-demotion already
 * uses — see src/watcher/watch-target-admin.ts's own doc), so the watcher
 * stops checking it. The `discovered_pages` ROW itself is never deleted —
 * only its `page_type` changes, which is exactly how "stop watching a
 * page" is already represented elsewhere in this schema. No migration
 * needed.
 */

import "server-only";

import { isWithinSourceRootPath } from "@/ingestion/adapters/web-crawl/discovery/url";
import { supabaseAdmin } from "@/lib/supabase-admin";

import { parseWebCrawlConfiguration, WEB_CRAWL_SOURCE_TYPE, type WebCrawlSourceConfigurationV1 } from "./types";
import { normalizeRootUrl } from "./url";

const MAX_NAME_LENGTH = 200;

export interface UpdateRetailerInput {
  dataSourceId: string;
  /** Omit to leave the name unchanged. */
  name?: string;
  /** Omit to leave the root URL unchanged. */
  rootUrl?: string;
}

export type UpdateRetailerResult =
  | { status: "ok"; demotedWatchTargets: number }
  | { status: "not_found" }
  | { status: "not_web_crawl" }
  | { status: "invalid_configuration" }
  | { status: "invalid"; reason: string }
  | { status: "error" };

export type SetRetailerActiveResult = { status: "ok" } | { status: "not_found" } | { status: "error" };

interface SourceRow {
  id: string;
  source_type: string;
  configuration: unknown;
}

async function loadSource(dataSourceId: string): Promise<SourceRow | null> {
  const { data, error } = await supabaseAdmin
    .from("data_sources")
    .select("id, source_type, configuration")
    .eq("id", dataSourceId)
    .maybeSingle();

  if (error) {
    console.error("[retailers] update: source lookup failed:", error.message);

    return null;
  }

  return (data as SourceRow | null) ?? null;
}

interface WatchTargetRow {
  id: string;
  normalized_url: string;
}

/**
 * Demotes any EXISTING `page_type='sale'` row for this source that no
 * longer falls within `config`'s root-path scope — never deletes anything,
 * only changes `page_type` (the schema's existing "stop watching"
 * representation).
 */
async function demoteOutOfScopeWatchTargets(dataSourceId: string, config: WebCrawlSourceConfigurationV1): Promise<number> {
  const { data, error } = await supabaseAdmin
    .from("discovered_pages")
    .select("id, normalized_url")
    .eq("data_source_id", dataSourceId)
    .eq("page_type", "sale");

  if (error || !data) {
    if (error) console.error("[retailers] update: watch-target scan failed:", error.message);

    return 0;
  }

  let rootPathname = "/";

  try {
    rootPathname = new URL(config.rootUrl).pathname;
  } catch {
    return 0;
  }

  const nowIso = new Date().toISOString();
  let demoted = 0;

  for (const row of data as WatchTargetRow[]) {
    let pathname: string;

    try {
      pathname = new URL(row.normalized_url).pathname;
    } catch {
      continue;
    }

    if (isWithinSourceRootPath(pathname, rootPathname)) {
      continue;
    }

    const { error: updateError } = await supabaseAdmin
      .from("discovered_pages")
      .update({
        page_type: "other",
        page_type_reason: "Root URL narrowed — page is now outside this retailer's configured scope.",
        updated_at: nowIso,
      })
      .eq("id", row.id);

    if (!updateError) {
      demoted += 1;
    }
  }

  return demoted;
}

export async function updateRetailer(input: UpdateRetailerInput): Promise<UpdateRetailerResult> {
  const source = await loadSource(input.dataSourceId);

  if (!source) {
    return { status: "not_found" };
  }

  if (source.source_type !== WEB_CRAWL_SOURCE_TYPE) {
    return { status: "not_web_crawl" };
  }

  if (!parseWebCrawlConfiguration(source.configuration)) {
    return { status: "invalid_configuration" };
  }

  const update: Record<string, unknown> = {};

  if (input.name !== undefined) {
    const name = input.name.trim();

    if (name.length === 0) {
      return { status: "invalid", reason: "Enter a retailer name." };
    }

    if (name.length > MAX_NAME_LENGTH) {
      return { status: "invalid", reason: "Retailer name is too long." };
    }

    update.name = name;
  }

  let newConfig: WebCrawlSourceConfigurationV1 | null = null;

  if (input.rootUrl !== undefined) {
    const normalized = normalizeRootUrl(input.rootUrl);

    if (!normalized.ok) {
      return { status: "invalid", reason: normalized.reason };
    }

    newConfig = { version: 1, rootUrl: normalized.value.href, hostname: normalized.value.hostname };
    update.configuration = newConfig;
  }

  if (Object.keys(update).length === 0) {
    return { status: "ok", demotedWatchTargets: 0 };
  }

  update.updated_at = new Date().toISOString();

  const { error } = await supabaseAdmin.from("data_sources").update(update).eq("id", input.dataSourceId);

  if (error) {
    console.error("[retailers] update: data source update failed:", error.message);

    return { status: "error" };
  }

  const demotedWatchTargets = newConfig ? await demoteOutOfScopeWatchTargets(input.dataSourceId, newConfig) : 0;

  return { status: "ok", demotedWatchTargets };
}

/**
 * Deactivate/reactivate — the PREFERRED normal Admin action over hard
 * delete (see Part C's FK audit: `import_runs.data_source_id` is `ON
 * DELETE RESTRICT`, and `discovered_pages.data_source_id` is `ON DELETE
 * CASCADE` — a hard delete would either be refused by the DB once any
 * import ever ran, or silently destroy the entire discovery/watch history
 * for a source with none. Deactivating only flips `is_active`, which the
 * watcher (due-watch-targets.ts) and the recurring-source scheduler
 * already gate on — an inactive source stops being watched/scheduled
 * immediately, with zero history touched.
 */
export async function setRetailerActive(dataSourceId: string, isActive: boolean): Promise<SetRetailerActiveResult> {
  const source = await loadSource(dataSourceId);

  if (!source) {
    return { status: "not_found" };
  }

  const { error } = await supabaseAdmin
    .from("data_sources")
    .update({ is_active: isActive, updated_at: new Date().toISOString() })
    .eq("id", dataSourceId);

  if (error) {
    console.error("[retailers] update: active-state update failed:", error.message);

    return { status: "error" };
  }

  return { status: "ok" };
}
