/**
 * All database access for retailer site discovery
 * (supabase/migrations/0020_retailer_discovery.sql). Server-only, same
 * posture as src/ingestion/repository.ts: everything here goes through
 * `supabaseAdmin`.
 *
 * Deliberately touches ONLY `discovered_pages` — never `products`,
 * `merchants`, `listings`, or `price_history`. Discovery is upstream of
 * ingestion (see this module's own package doc); nothing here feeds those
 * tables, that is Phase 3's job.
 */

import "server-only";

import { supabaseAdmin } from "@/lib/supabase-admin";

import type { DiscoveredPageCandidate, DiscoveryMethod, DiscoveryStatus, PageType } from "./types";

function toMessage(error: unknown): string {
  return typeof error === "object" && error !== null && "message" in error
    ? String((error as { message?: unknown }).message)
    : String(error);
}

// -----------------------------------------------------------------------------
// Upsert
// -----------------------------------------------------------------------------

/** Batches of this size keep the pre-check `.in()` filter well within a safe URL/query length regardless of how many candidates one run produces. */
const EXISTENCE_CHECK_CHUNK_SIZE = 100;

function chunk<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];

  for (let index = 0; index < items.length; index += size) {
    chunks.push(items.slice(index, index + size));
  }

  return chunks;
}

async function loadExistingNormalizedUrls(dataSourceId: string, normalizedUrls: string[]): Promise<Set<string>> {
  const existing = new Set<string>();

  for (const batch of chunk(normalizedUrls, EXISTENCE_CHECK_CHUNK_SIZE)) {
    const { data, error } = await supabaseAdmin
      .from("discovered_pages")
      .select("normalized_url")
      .eq("data_source_id", dataSourceId)
      .in("normalized_url", batch);

    if (error) {
      console.error("[discovery] existing-page lookup failed:", error.message);
      continue;
    }

    for (const row of (data ?? []) as Array<{ normalized_url: string }>) {
      existing.add(row.normalized_url);
    }
  }

  return existing;
}

export interface UpsertDiscoveredPagesResult {
  inserted: number;
  updated: number;
}

/**
 * Batched upsert against the `(data_source_id, normalized_url)` unique key
 * (migration 0020) — never one insert per URL. `first_discovered_at` and
 * `created_at` are deliberately OMITTED from the row payload: PostgREST's
 * upsert only overwrites columns present in the payload, so omitting them
 * lets the column DEFAULT (`now()`) apply on a genuine insert while leaving
 * an existing row's original values untouched on conflict — the same
 * "identity columns are never patched" rule src/ingestion/repository.ts's
 * mutableListingFields already follows for listings' `first_seen_at`.
 *
 * `inserted`/`updated` are computed from a pre-check read (which normalized
 * URLs already exist for this source), not from the upsert response itself
 * — supabase-js's upsert result does not distinguish an insert from an
 * update per row.
 */
export async function upsertDiscoveredPages(
  dataSourceId: string,
  candidates: DiscoveredPageCandidate[]
): Promise<UpsertDiscoveredPagesResult> {
  if (candidates.length === 0) {
    return { inserted: 0, updated: 0 };
  }

  const normalizedUrls = candidates.map((candidate) => candidate.normalizedUrl);
  const existing = await loadExistingNormalizedUrls(dataSourceId, normalizedUrls);
  const nowIso = new Date().toISOString();

  const rows = candidates.map((candidate) => ({
    data_source_id: dataSourceId,
    url: candidate.rawUrl,
    normalized_url: candidate.normalizedUrl,
    page_type: candidate.classification.pageType,
    page_type_confidence: candidate.classification.confidence,
    page_type_reason: candidate.classification.reason,
    discovery_status: candidate.discoveryStatus,
    discovery_method: candidate.discoveryMethod,
    discovered_from: candidate.discoveredFrom,
    robots_allowed: candidate.robotsAllowed,
    last_discovered_at: nowIso,
    updated_at: nowIso,
  }));

  const { error } = await supabaseAdmin
    .from("discovered_pages")
    .upsert(rows, { onConflict: "data_source_id,normalized_url" });

  if (error) {
    console.error("[discovery] upsert failed:", error.message);

    return { inserted: 0, updated: 0 };
  }

  const inserted = normalizedUrls.filter((url) => !existing.has(url)).length;

  return { inserted, updated: normalizedUrls.length - inserted };
}

// -----------------------------------------------------------------------------
// Manual registration ("Add Watch URL")
// -----------------------------------------------------------------------------

export interface UpsertManualWatchUrlResult {
  id: string;
  /** True when no row existed for (data_source_id, normalized_url) before this call. */
  created: boolean;
  /** True when a row already existed with a page_type OTHER than 'sale' (e.g. an older watcher run had classified it 'other') and this call promoted it back. */
  promoted: boolean;
}

export type UpsertManualWatchUrlOutcome = { status: "ok"; result: UpsertManualWatchUrlResult } | { status: "error" };

interface ExistingPageTypeRow {
  id: string;
  page_type: PageType;
}

/**
 * The one write behind "Add Watch URL" (src/watcher/register-watch-url.ts).
 * Called only AFTER the caller has already verified the URL is watchable via
 * the real safeFetchText -> extractDealPageProductSignals ->
 * assessDealWatchTarget pipeline — this function itself does no verification,
 * it only persists the already-verified result.
 *
 * Reuses the exact same `(data_source_id, normalized_url)` unique key as
 * upsertDiscoveredPages, so a URL already known to discovery (regardless of
 * its current page_type, including 'other') is promoted in place rather than
 * duplicated. `watch_fingerprint`/`watch_last_changed_at` are explicitly
 * reset to null so the next scheduler check establishes a clean baseline,
 * never diffing against stale state from a prior classification.
 */
export async function upsertManualWatchUrl(input: {
  dataSourceId: string;
  rawUrl: string;
  normalizedUrl: string;
}): Promise<UpsertManualWatchUrlOutcome> {
  const { data: existing, error: existingError } = await supabaseAdmin
    .from("discovered_pages")
    .select("id, page_type")
    .eq("data_source_id", input.dataSourceId)
    .eq("normalized_url", input.normalizedUrl)
    .maybeSingle();

  if (existingError) {
    console.error("[discovery] manual watch-url existence check failed:", existingError.message);

    return { status: "error" };
  }

  const existingRow = existing as ExistingPageTypeRow | null;
  // Captured now, before the upsert below — never read from `existingRow`
  // again afterward, since it is the SAME row this call is about to mutate.
  const wasCreated = existingRow === null;
  const wasPromoted = existingRow !== null && existingRow.page_type !== "sale";
  const nowIso = new Date().toISOString();

  const { data, error } = await supabaseAdmin
    .from("discovered_pages")
    .upsert(
      [
        {
          data_source_id: input.dataSourceId,
          url: input.rawUrl,
          normalized_url: input.normalizedUrl,
          page_type: "sale",
          page_type_confidence: 1,
          page_type_reason: "Manually registered and verified by an admin (Add Watch URL).",
          discovery_status: "discovered",
          discovery_method: "manual",
          discovered_from: null,
          robots_allowed: null,
          watch_fingerprint: null,
          watch_last_changed_at: null,
          last_discovered_at: nowIso,
          updated_at: nowIso,
        },
      ],
      { onConflict: "data_source_id,normalized_url" }
    )
    .select("id")
    .single();

  if (error || !data) {
    console.error("[discovery] manual watch-url upsert failed:", error?.message ?? "no row returned");

    return { status: "error" };
  }

  return {
    status: "ok",
    result: {
      id: (data as { id: string }).id,
      created: wasCreated,
      promoted: wasPromoted,
    },
  };
}

// -----------------------------------------------------------------------------
// Bulk registration (AI Retailer Scout — Part 5/7)
// -----------------------------------------------------------------------------

export interface VerifiedWatchTarget {
  rawUrl: string;
  normalizedUrl: string;
  /**
   * Generic Website Retailer discovery mode accuracy fix (production
   * follow-up): the candidate's OWN classified page_type ('sale' or
   * 'category') — preserved through Scout verification instead of being
   * collapsed to a hardcoded 'sale', so a validated CATALOG page can still
   * be reported as Mode: Catalog fallback (not indistinguishable from a
   * real deal hub) after this call. Defaults to 'sale' when omitted —
   * every existing caller/test that never set this keeps writing 'sale'
   * exactly as before.
   */
  pageType?: "sale" | "category";
}

export interface UpsertVerifiedWatchTargetsResult {
  created: number;
  promoted: number;
  /** Already at its target page_type (validated) for this source — deliberately NOT written, see this function's own doc. */
  unchanged: number;
}

export type UpsertVerifiedWatchTargetsOutcome =
  | { status: "ok"; result: UpsertVerifiedWatchTargetsResult }
  | { status: "error" };

/**
 * Bulk counterpart to upsertManualWatchUrl, for a batch of targets ALREADY
 * verified in the SAME operation (the AI Retailer Scout's WATCH + confidence
 * + assessDealWatchTarget pipeline, run-retailer-scout.ts) — this function
 * does no fetching and no re-verification, only DB writes. It exists
 * specifically to replace the one-SELECT-plus-one-upsert-per-target loop
 * that production logs showed exhausting the Cloudflare Worker subrequest
 * budget (repeated "manual watch-url existence check" / "manual watch-url
 * upsert" pairs, one per DeepSeek WATCH verdict): this does AT MOST one
 * chunked existence read plus one chunked bulk upsert for the ENTIRE batch,
 * regardless of how many targets it contains.
 *
 * URLs are deduped by normalizedUrl first (last one wins — the Scout is not
 * expected to ever emit the same URL twice, this is defensive). Only
 * `created` (no prior row) and `promoted` (a prior row existed with
 * page_type OTHER than 'sale') targets are actually written, and both get
 * their watch_fingerprint/watch_last_changed_at reset to null so the next
 * watcher check establishes a clean baseline — the same "new/promoted watch
 * page resets its baseline" behavior upsertManualWatchUrl already has.
 * `unchanged` targets (already a valid page_type='sale' watch target) are
 * INTENTIONALLY skipped entirely — Part 19's own requirement: a repeated
 * "Scan Now" registering the same already-valid deal hub again must never
 * reset its fingerprint and force an unnecessary watcher re-baseline.
 *
 * Never touches products/deals/social tables, same scope as every other
 * function in this module.
 */
export async function upsertVerifiedWatchTargets(
  dataSourceId: string,
  targets: VerifiedWatchTarget[]
): Promise<UpsertVerifiedWatchTargetsOutcome> {
  if (targets.length === 0) {
    return { status: "ok", result: { created: 0, promoted: 0, unchanged: 0 } };
  }

  const byNormalizedUrl = new Map<string, VerifiedWatchTarget>();

  for (const target of targets) {
    byNormalizedUrl.set(target.normalizedUrl, target);
  }

  const deduped = Array.from(byNormalizedUrl.values());
  const normalizedUrls = deduped.map((target) => target.normalizedUrl);

  const existingPageTypes = new Map<string, PageType>();

  try {
    for (const batch of chunk(normalizedUrls, EXISTENCE_CHECK_CHUNK_SIZE)) {
      const { data, error } = await supabaseAdmin
        .from("discovered_pages")
        .select("normalized_url, page_type")
        .eq("data_source_id", dataSourceId)
        .in("normalized_url", batch);

      if (error) {
        console.error("[discovery] verified watch-target existence lookup failed:", error.message);

        return { status: "error" };
      }

      for (const row of (data ?? []) as Array<{ normalized_url: string; page_type: PageType }>) {
        existingPageTypes.set(row.normalized_url, row.page_type);
      }
    }
  } catch (error) {
    console.error("[discovery] verified watch-target existence lookup threw:", toMessage(error));

    return { status: "error" };
  }

  let created = 0;
  let promoted = 0;
  let unchanged = 0;
  const nowIso = new Date().toISOString();
  const rowsToWrite: Record<string, unknown>[] = [];

  for (const target of deduped) {
    const targetPageType = target.pageType ?? "sale";
    const existingType = existingPageTypes.get(target.normalizedUrl);

    if (existingType === undefined) {
      created += 1;
    } else if (existingType !== targetPageType) {
      promoted += 1;
    } else {
      unchanged += 1;
      continue;
    }

    rowsToWrite.push({
      data_source_id: dataSourceId,
      url: target.rawUrl,
      normalized_url: target.normalizedUrl,
      page_type: targetPageType,
      page_type_confidence: 1,
      page_type_reason: "Registered by the AI Retailer Scout and verified within the same scan operation.",
      discovery_status: "discovered",
      discovery_method: "manual",
      discovered_from: null,
      robots_allowed: null,
      watch_fingerprint: null,
      watch_last_changed_at: null,
      last_discovered_at: nowIso,
      updated_at: nowIso,
    });
  }

  try {
    for (const batch of chunk(rowsToWrite, EXISTENCE_CHECK_CHUNK_SIZE)) {
      const { error } = await supabaseAdmin.from("discovered_pages").upsert(batch, { onConflict: "data_source_id,normalized_url" });

      if (error) {
        console.error("[discovery] verified watch-target bulk upsert failed:", error.message);

        return { status: "error" };
      }
    }
  } catch (error) {
    console.error("[discovery] verified watch-target bulk upsert threw:", toMessage(error));

    return { status: "error" };
  }

  return { status: "ok", result: { created, promoted, unchanged } };
}

// -----------------------------------------------------------------------------
// Read
// -----------------------------------------------------------------------------

export interface DiscoveredPageRow {
  id: string;
  url: string;
  normalizedUrl: string;
  pageType: PageType;
  pageTypeConfidence: number;
  pageTypeReason: string | null;
  discoveryStatus: DiscoveryStatus;
  discoveryMethod: DiscoveryMethod;
  discoveredFrom: string | null;
  robotsAllowed: boolean | null;
  firstDiscoveredAt: string;
  lastDiscoveredAt: string;
  lastCheckedAt: string | null;
  nextCheckAt: string | null;
  /** Deal watcher (src/watcher/*) state — when watch_fingerprint last actually CHANGED, not merely re-checked. Only ever set for page_type='sale' rows; null for every other row (never checked by the watcher, since only 'sale' rows are watch targets). See supabase/migrations/0021_deal_watch_snapshot.sql. */
  watchLastChangedAt: string | null;
}

export interface GetDiscoveredPagesParams {
  dataSourceId: string;
  /** 1-based. Ignored when `offset` is given. */
  page: number;
  pageSize: number;
  /**
   * Overrides the page-derived `from` with an exact row offset — used by
   * the deal-first monitoring priority split (collector.ts's
   * collectProductPageChunk): its "known-deal" and "ordinary" tiers are two
   * separately-sized slices of two DIFFERENT filtered result sets, which
   * page/pageSize's own `(page-1)*pageSize` arithmetic cannot address once
   * a chunk boundary falls mid-tier. Omitted means the existing
   * page/pageSize behavior, unchanged for every other caller.
   */
  offset?: number;
  /** Restricts to one page_type — e.g. the Phase 3 product collector reading only 'product' rows. Omitted means "every type", the admin discovery list's own behavior. */
  pageType?: PageType;
  /** Restricts to one discovery_status — e.g. the Phase 3 collector reading only 'discovered' rows, never 'blocked' (robots-disallowed) or 'error'. Omitted means "every status". */
  discoveryStatus?: DiscoveryStatus;
  /** Case-insensitive substring match against `discovered_from` (the sitemap/page URL this row was found via) — e.g. the Phase 3 collector prioritizing pages discovered from a product-flavored sitemap ("product-sitemap.xml") over an arbitrary unknown page. `%`/`_` are escaped so an arbitrary value can never be (mis)used as an ILIKE wildcard. */
  discoveredFromContains?: string;
  /** Restricts to an explicit set of `normalized_url` values — the deal-first "known active/candidate deal" monitoring tier (collector.ts). Bounded, matching the existing EXISTENCE_CHECK_CHUNK_SIZE-style `.in()` usage elsewhere in this codebase. */
  normalizedUrlIn?: string[];
}

function escapeIlikeValue(value: string): string {
  return value.replace(/[%_]/g, (char) => `\\${char}`);
}

export type GetDiscoveredPagesResult =
  | { status: "ok"; pages: DiscoveredPageRow[]; total: number }
  | { status: "error" };

interface RawDiscoveredPageRow {
  id: string;
  url: string;
  normalized_url: string;
  page_type: PageType;
  page_type_confidence: number | string;
  page_type_reason: string | null;
  discovery_status: DiscoveryStatus;
  discovery_method: DiscoveryMethod;
  discovered_from: string | null;
  robots_allowed: boolean | null;
  first_discovered_at: string;
  last_discovered_at: string;
  last_checked_at: string | null;
  next_check_at: string | null;
  watch_last_changed_at: string | null;
}

function toDiscoveredPageRow(row: RawDiscoveredPageRow): DiscoveredPageRow {
  return {
    id: row.id,
    url: row.url,
    normalizedUrl: row.normalized_url,
    pageType: row.page_type,
    pageTypeConfidence: Number(row.page_type_confidence),
    pageTypeReason: row.page_type_reason,
    discoveryStatus: row.discovery_status,
    discoveryMethod: row.discovery_method,
    discoveredFrom: row.discovered_from,
    robotsAllowed: row.robots_allowed,
    firstDiscoveredAt: row.first_discovered_at,
    lastDiscoveredAt: row.last_discovered_at,
    lastCheckedAt: row.last_checked_at,
    nextCheckAt: row.next_check_at,
    watchLastChangedAt: row.watch_last_changed_at,
  };
}

/** Paginated, newest-discovered-first — the one read path both /admin/sources/[id]/discovery and a future Phase 3 collector use. */
export async function getDiscoveredPages(params: GetDiscoveredPagesParams): Promise<GetDiscoveredPagesResult> {
  try {
    let countQuery = supabaseAdmin
      .from("discovered_pages")
      .select("id", { count: "exact", head: true })
      .eq("data_source_id", params.dataSourceId);

    if (params.pageType) {
      countQuery = countQuery.eq("page_type", params.pageType);
    }

    if (params.discoveryStatus) {
      countQuery = countQuery.eq("discovery_status", params.discoveryStatus);
    }

    if (params.discoveredFromContains) {
      countQuery = countQuery.ilike("discovered_from", `%${escapeIlikeValue(params.discoveredFromContains)}%`);
    }

    if (params.normalizedUrlIn) {
      countQuery = countQuery.in("normalized_url", params.normalizedUrlIn);
    }

    const { count, error: countError } = await countQuery;

    if (countError) {
      console.error("[discovery] page count query failed:", countError.message);

      return { status: "error" };
    }

    const total = count ?? 0;
    let from: number;
    let to: number;

    if (params.offset !== undefined) {
      from = Math.max(0, params.offset);
      to = from + params.pageSize - 1;
    } else {
      const totalPages = Math.max(1, Math.ceil(total / params.pageSize));
      const safePage = Math.min(Math.max(params.page, 1), totalPages);

      from = (safePage - 1) * params.pageSize;
      to = from + params.pageSize - 1;
    }

    let listQuery = supabaseAdmin
      .from("discovered_pages")
      .select(
        "id, url, normalized_url, page_type, page_type_confidence, page_type_reason, discovery_status, discovery_method, discovered_from, robots_allowed, first_discovered_at, last_discovered_at, last_checked_at, next_check_at, watch_last_changed_at"
      )
      .eq("data_source_id", params.dataSourceId);

    if (params.pageType) {
      listQuery = listQuery.eq("page_type", params.pageType);
    }

    if (params.discoveryStatus) {
      listQuery = listQuery.eq("discovery_status", params.discoveryStatus);
    }

    if (params.discoveredFromContains) {
      listQuery = listQuery.ilike("discovered_from", `%${escapeIlikeValue(params.discoveredFromContains)}%`);
    }

    if (params.normalizedUrlIn) {
      listQuery = listQuery.in("normalized_url", params.normalizedUrlIn);
    }

    // `id` is a required secondary sort key, not cosmetic: every row
    // upserted within the SAME discovery run shares an identical
    // `last_discovered_at` timestamp (upsertDiscoveredPages computes it once
    // per batch, above), so `last_discovered_at` alone leaves ties in an
    // UNDEFINED order across separate requests — Postgres makes no ordering
    // guarantee among tied rows without one. The chunked website-collection
    // cursor (src/ingestion/adapters/web-crawl/collector.ts's
    // collectProductPageChunk) depends on this exact page-by-page order
    // staying identical across many separate paginated calls; without a
    // stable tiebreaker, resuming a chunk could silently re-visit or skip
    // pages.
    const { data, error } = await listQuery
      .order("last_discovered_at", { ascending: false })
      .order("id", { ascending: true })
      .range(from, to);

    if (error) {
      console.error("[discovery] page list query failed:", error.message);

      return { status: "error" };
    }

    const rows = (data ?? []) as unknown as RawDiscoveredPageRow[];

    return { status: "ok", pages: rows.map(toDiscoveredPageRow), total };
  } catch (error) {
    console.error("[discovery] page list query threw:", toMessage(error));

    return { status: "error" };
  }
}

// -----------------------------------------------------------------------------
// Recheck
// -----------------------------------------------------------------------------

export interface MarkDiscoveryCheckedInput {
  discoveryStatus: DiscoveryStatus;
  robotsAllowed?: boolean | null;
}

/**
 * Updates ONE already-known page's checked state — used for the small set
 * of pages this run actually fetched (HTML fallback seeds), never for a
 * sitemap-listed URL discovery never fetched itself. `next_check_at` is
 * deliberately never set here — Phase 2 has no recheck cadence of its own;
 * that is a later phase's decision.
 */
export async function markDiscoveryChecked(id: string, input: MarkDiscoveryCheckedInput): Promise<boolean> {
  const update: Record<string, unknown> = {
    discovery_status: input.discoveryStatus,
    last_checked_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };

  if (input.robotsAllowed !== undefined) {
    update.robots_allowed = input.robotsAllowed;
  }

  const { error } = await supabaseAdmin.from("discovered_pages").update(update).eq("id", id);

  if (error) {
    console.error("[discovery] markDiscoveryChecked failed:", error.message);

    return false;
  }

  return true;
}
