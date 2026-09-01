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
