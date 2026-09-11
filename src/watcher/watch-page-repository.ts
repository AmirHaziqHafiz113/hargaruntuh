/**
 * Database access for the continuous deal watcher. Server-only, same
 * posture as src/ingestion/adapters/web-crawl/discovery/repository.ts:
 * everything here goes through `supabaseAdmin`.
 *
 * Deliberately reuses `discovered_pages` end to end (task item 1: "Reuse
 * discovered_pages if possible") rather than a new table:
 *   - a WATCH TARGET is a `discovered_pages` row already classified
 *     `page_type = 'sale'` by the EXISTING classifier
 *     (discovery/classify.ts) — never the root catalogue URL.
 *   - watch snapshot state (task item 2) lives on that SAME row:
 *     `last_checked_at` (already existed, reused as-is) plus two new,
 *     purely additive columns from supabase/migrations/0021_deal_watch_snapshot.sql
 *     (`watch_fingerprint`, `watch_last_changed_at`) — see that file's own
 *     doc for why a small migration was genuinely necessary here.
 *   - "previously known product links" (task item 3) is answered by
 *     whether a normalized URL already exists as a `discovered_pages` row
 *     for this source at all, regardless of how it originally got there —
 *     no second, parallel "known links" store.
 *   - newly found product links are registered back into
 *     `discovered_pages` via the EXISTING upsertDiscoveredPages
 *     (discovery/repository.ts), `discovery_method: 'link'`,
 *     `discovered_from` = the watch page's own URL — so they show up in
 *     the SAME admin discovery inventory as any other discovered page.
 */

import "server-only";

import { classifyPageUrl } from "@/ingestion/adapters/web-crawl/discovery/classify";
import { upsertDiscoveredPages, type UpsertDiscoveredPagesResult } from "@/ingestion/adapters/web-crawl/discovery/repository";
import type { DiscoveredPageCandidate } from "@/ingestion/adapters/web-crawl/discovery/types";
import { supabaseAdmin } from "@/lib/supabase-admin";

import { VALIDATED_PAGE_TYPE_CONFIDENCE, WATCHABLE_HUB_PAGE_TYPES } from "./due-watch-targets";
import type { WatchTarget } from "./types";

/** Bounded, matching the existing EXISTENCE_CHECK_CHUNK_SIZE-style `.in()` usage elsewhere in this codebase (discovery/repository.ts) — a single watch-page check's link set is already bounded by MAX_LINKS_SCANNED_PER_WATCH_PAGE, well under this. */
const KNOWN_URL_CHECK_CHUNK_SIZE = 100;

function chunk<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];

  for (let index = 0; index < items.length; index += size) {
    chunks.push(items.slice(index, index + size));
  }

  return chunks;
}

/**
 * Every current HUB watch target for one source: `discovered_pages` rows
 * classified `page_type IN WATCHABLE_HUB_PAGE_TYPES` ('sale' — Tier 1 — or
 * 'category' — Tier 2, generic Website Retailer discovery, Part A; see
 * due-watch-targets.ts's own doc for why both flow through the identical
 * downstream pipeline) AND `page_type_confidence = VALIDATED_PAGE_TYPE_CONFIDENCE`
 * (production bug fix — see due-watch-targets.ts's own doc for the full
 * "SenHeng reached 112 Watch Targets" incident: a raw, never-verified
 * discovery classification must never become a recurring watch target,
 * here or anywhere else) with `discovery_status = 'discovered'` (never
 * `blocked`/`error` — those are never fetched, same rule the batch
 * collector already applies to `product`-typed rows). Unbounded query — a
 * retailer's VALIDATED promo/sale/catalog sections stay a small, fixed
 * handful by construction (Scout's own bounded verification is the only
 * way a row reaches this confidence level), nothing like the scale of its
 * raw discovered candidate pool.
 */
export async function loadWatchTargets(dataSourceId: string): Promise<WatchTarget[]> {
  try {
    const { data, error } = await supabaseAdmin
      .from("discovered_pages")
      .select("id, url, normalized_url")
      .eq("data_source_id", dataSourceId)
      .in("page_type", WATCHABLE_HUB_PAGE_TYPES)
      .eq("page_type_confidence", VALIDATED_PAGE_TYPE_CONFIDENCE)
      .eq("discovery_status", "discovered");

    if (error) {
      console.error("[watcher] loadWatchTargets failed:", error.message);

      return [];
    }

    return (data ?? []).map((row) => {
      const typed = row as { id: string; url: string; normalized_url: string };

      return { discoveredPageId: typed.id, url: typed.url, normalizedUrl: typed.normalized_url };
    });
  } catch (error) {
    console.error("[watcher] loadWatchTargets threw:", error);

    return [];
  }
}

export interface WatchSnapshot {
  fingerprint: string | null;
}

/**
 * `fingerprint: null` here is a MEANINGFUL, distinct outcome from a lookup
 * failure — it means the row genuinely exists but has never been fingerprinted
 * before (a brand-new watch target), which is exactly what
 * check-deal-watch-page.ts treats as "first-ever check, establish a
 * baseline" (task's own explicit "first-run baseline" requirement). A
 * genuine lookup failure (`status: "error"`) is kept separate on purpose:
 * it must NEVER be silently treated as "first run" (that would re-baseline
 * — and silently swallow real deltas for — an already-established watch
 * page on a transient DB hiccup); the caller instead treats it exactly
 * like a fetch failure — no fetch attempted, nothing written, retried on
 * the next due check.
 */
export type WatchSnapshotLookup = { status: "ok"; snapshot: WatchSnapshot | null } | { status: "error" };

export async function loadWatchSnapshot(discoveredPageId: string): Promise<WatchSnapshotLookup> {
  try {
    const { data, error } = await supabaseAdmin
      .from("discovered_pages")
      .select("watch_fingerprint")
      .eq("id", discoveredPageId)
      .maybeSingle();

    if (error) {
      console.error("[watcher] loadWatchSnapshot failed:", error.message);

      return { status: "error" };
    }

    if (!data) {
      // The discovered_pages row itself is gone (rare race: deleted between
      // being selected as a watch target and this lookup) — treated the
      // same as a genuine lookup failure, never as "first run".
      return { status: "error" };
    }

    return { status: "ok", snapshot: { fingerprint: (data as { watch_fingerprint: string | null }).watch_fingerprint } };
  } catch (error) {
    console.error("[watcher] loadWatchSnapshot threw:", error);

    return { status: "error" };
  }
}

export interface SaveWatchSnapshotInput {
  fingerprint: string;
  /** Whether THIS check's fingerprint differs from the previously stored one — decides whether watch_fingerprint/watch_last_changed_at are overwritten, never whether last_checked_at is (that always advances). */
  changed: boolean;
}

/**
 * `last_checked_at` always advances — every check, changed or not, is a
 * real check. `watch_fingerprint`/`watch_last_changed_at` are only
 * rewritten when `changed` is true; on an unchanged check they are left
 * exactly as they already were; the "last change" fact should only ever
 * move forward when a change genuinely happened.
 */
export async function saveWatchSnapshot(discoveredPageId: string, input: SaveWatchSnapshotInput): Promise<void> {
  const nowIso = new Date().toISOString();
  const update: Record<string, unknown> = { last_checked_at: nowIso, updated_at: nowIso };

  if (input.changed) {
    update.watch_fingerprint = input.fingerprint;
    update.watch_last_changed_at = nowIso;
  }

  try {
    const { error } = await supabaseAdmin.from("discovered_pages").update(update).eq("id", discoveredPageId);

    if (error) {
      console.error("[watcher] saveWatchSnapshot failed:", error.message);
    }
  } catch (error) {
    console.error("[watcher] saveWatchSnapshot threw:", error);
  }
}

/**
 * Backoff fix (Step 0 Part 17) — advances ONLY `last_checked_at`, never
 * `watch_fingerprint`/`watch_last_changed_at`. Before this existed, a
 * target whose fetch failed (timeout/429/403/5xx) left `last_checked_at`
 * completely untouched (checkDealWatchPage returns before ever calling
 * saveWatchSnapshot on an error path) — which meant due-watch-targets.ts's
 * own due query kept selecting it again on literally the VERY NEXT tick,
 * forever, for a persistently-broken page: worse than normal cadence, not
 * better. Calling this on an error path makes a failing target fall back
 * to the SAME WATCH_PAGE_MIN_INTERVAL_SECONDS cadence a healthy page
 * already gets — the minimum viable "do not hammer a retailer
 * indefinitely" behavior, achievable with the EXISTING `last_checked_at`
 * column and no migration. True exponential/capped backoff (distinguishing
 * a first failure from a tenth consecutive one) would need either a new
 * counter column or per-target state a future Durable Object could hold
 * without touching Supabase at all — see the Step 0 report's own "adaptive
 * watcher" section for why that was deliberately not built this task.
 */
export async function markWatchPageCheckFailed(discoveredPageId: string): Promise<void> {
  const nowIso = new Date().toISOString();

  try {
    const { error } = await supabaseAdmin
      .from("discovered_pages")
      .update({ last_checked_at: nowIso, updated_at: nowIso })
      .eq("id", discoveredPageId);

    if (error) {
      console.error("[watcher] markWatchPageCheckFailed failed:", error.message);
    }
  } catch (error) {
    console.error("[watcher] markWatchPageCheckFailed threw:", error);
  }
}

/**
 * Which of `candidateUrls` already exist as a `discovered_pages` row for
 * this source, regardless of page_type/discovery_method/discovery_status
 * — "previously known" (task item 3) means "we have seen this URL before
 * at all", not merely "we have seen it as a product". A failed lookup
 * degrades to an EMPTY known set (every candidate treated as new) rather
 * than blocking the check — the worst case is a few redundant fetches on
 * already-known products, never silently skipping genuinely new ones.
 */
export async function loadKnownProductUrls(dataSourceId: string, candidateUrls: string[]): Promise<Set<string>> {
  const known = new Set<string>();

  if (candidateUrls.length === 0) {
    return known;
  }

  for (const batch of chunk(candidateUrls, KNOWN_URL_CHECK_CHUNK_SIZE)) {
    try {
      const { data, error } = await supabaseAdmin
        .from("discovered_pages")
        .select("normalized_url")
        .eq("data_source_id", dataSourceId)
        .in("normalized_url", batch);

      if (error) {
        console.error("[watcher] loadKnownProductUrls failed:", error.message);
        continue;
      }

      for (const row of (data ?? []) as Array<{ normalized_url: string }>) {
        known.add(row.normalized_url);
      }
    } catch (error) {
      console.error("[watcher] loadKnownProductUrls threw:", error);
    }
  }

  return known;
}

/**
 * Registers newly found product links back into `discovered_pages` —
 * reusing the existing batched upsert verbatim, never a second write path.
 * `discoveryMethod: 'link'` and `discoveredFrom: watchPageUrl` mirror
 * exactly how discover.ts's own HTML-fallback link discovery already
 * records provenance; a link found by the watcher is recorded no
 * differently from one found by ordinary discovery, so the admin
 * discovery inventory does not need to know these two paths exist.
 */
export async function registerNewProductLinks(
  dataSourceId: string,
  hostname: string,
  watchPageUrl: string,
  newUrls: string[]
): Promise<UpsertDiscoveredPagesResult> {
  if (newUrls.length === 0) {
    return { inserted: 0, updated: 0 };
  }

  const candidates: DiscoveredPageCandidate[] = newUrls.map((url) => {
    let pathname = "/";

    try {
      pathname = new URL(url).pathname;
    } catch {
      // Unreachable in practice: every url here already passed
      // normalizeCandidateUrl inside watch-page-links.ts. Falls back to
      // "/" (classifies as unknown) rather than throwing.
    }

    return {
      rawUrl: url,
      normalizedUrl: url,
      hostname,
      classification: classifyPageUrl(pathname),
      discoveryMethod: "link" as const,
      discoveredFrom: watchPageUrl,
      robotsAllowed: null,
      discoveryStatus: "discovered" as const,
    };
  });

  return upsertDiscoveredPages(dataSourceId, candidates);
}

/**
 * Which product URLs have EVER been registered as discovered FROM this
 * specific watch page (`discovered_from` = the watch page's own
 * normalized URL) — the durable "known members of this hub" set task item
 * 11's removal detection needs, reusing the EXISTING `discovered_from`
 * column (already stamped by registerNewProductLinks above) rather than
 * inventing a new per-page product-list store. A failed lookup degrades to
 * an empty set (no removals reported this check) rather than blocking the
 * check — removal is an informational signal only (task item 11), never
 * safety-critical.
 */
export async function loadProductUrlsDiscoveredFrom(dataSourceId: string, watchPageUrl: string): Promise<Set<string>> {
  const known = new Set<string>();

  try {
    const { data, error } = await supabaseAdmin
      .from("discovered_pages")
      .select("normalized_url")
      .eq("data_source_id", dataSourceId)
      .eq("discovered_from", watchPageUrl);

    if (error) {
      console.error("[watcher] loadProductUrlsDiscoveredFrom failed:", error.message);

      return known;
    }

    for (const row of (data ?? []) as Array<{ normalized_url: string }>) {
      known.add(row.normalized_url);
    }

    return known;
  } catch (error) {
    console.error("[watcher] loadProductUrlsDiscoveredFrom threw:", error);

    return known;
  }
}

/**
 * Reads each URL's LAST observed card-local discountPercent
 * (`discovered_pages.watch_last_discount_percent`, migration 0022) — the
 * prior value discount-delta detection (check-deal-watch-page.ts) compares
 * THIS check's discountPercent against. A URL missing from the returned
 * map means either it has no discovered_pages row for this source yet, or
 * it has never been observed with a parseable discount — both cases the
 * caller already treats identically ("nothing to compare against yet").
 */
export async function loadKnownDiscountPercents(dataSourceId: string, urls: string[]): Promise<Map<string, number>> {
  const known = new Map<string, number>();

  if (urls.length === 0) {
    return known;
  }

  for (const batch of chunk(urls, KNOWN_URL_CHECK_CHUNK_SIZE)) {
    try {
      const { data, error } = await supabaseAdmin
        .from("discovered_pages")
        .select("normalized_url, watch_last_discount_percent")
        .eq("data_source_id", dataSourceId)
        .in("normalized_url", batch);

      if (error) {
        console.error("[watcher] loadKnownDiscountPercents failed:", error.message);
        continue;
      }

      for (const row of (data ?? []) as Array<{ normalized_url: string; watch_last_discount_percent: number | string | null }>) {
        if (row.watch_last_discount_percent === null) {
          continue;
        }

        const value = Number(row.watch_last_discount_percent);

        if (Number.isFinite(value)) {
          known.set(row.normalized_url, value);
        }
      }
    } catch (error) {
      console.error("[watcher] loadKnownDiscountPercents threw:", error);
    }
  }

  return known;
}

/**
 * Write-through for the SAME column `loadKnownDiscountPercents` reads —
 * called on every baseline/changed check (never on `unchanged`, since by
 * definition nothing in the v3 fingerprint — discountPercent included —
 * differs there) so the next check's comparison, and the periodic-recheck
 * "largest discount" priority (periodic-recheck.ts), always see the
 * latest observed value. Each URL is updated independently (bounded batch
 * — a single watch-page check's signal count is already small); one
 * row's failure is logged and skipped, never blocks the others.
 */
export async function saveKnownDiscountPercents(
  dataSourceId: string,
  entries: Array<{ url: string; discountPercent: number }>
): Promise<void> {
  for (const entry of entries) {
    try {
      const { error } = await supabaseAdmin
        .from("discovered_pages")
        .update({ watch_last_discount_percent: entry.discountPercent, updated_at: new Date().toISOString() })
        .eq("data_source_id", dataSourceId)
        .eq("normalized_url", entry.url);

      if (error) {
        console.error("[watcher] saveKnownDiscountPercents failed:", error.message);
      }
    } catch (error) {
      console.error("[watcher] saveKnownDiscountPercents threw:", error);
    }
  }
}

/**
 * Flips a watch target's `page_type` from `'sale'` to the EXISTING `'other'`
 * value (task item 3: "sale -> other" — reusing an existing, semantically
 * correct page_type rather than a new column/state). Once flipped,
 * due-watch-targets.ts's own `page_type = 'sale'` filter naturally excludes
 * this row forever — no separate "ignore list" or new schema is needed.
 * `page_type_reason` is overwritten with the disqualification reason
 * (visible on /admin/sources/[id]/discovery) so an admin can see WHY a
 * page stopped being watched, not just that it did.
 */
export async function markDiscoveredPageNotWatchable(discoveredPageId: string, reason: string): Promise<void> {
  const nowIso = new Date().toISOString();

  try {
    const { error } = await supabaseAdmin
      .from("discovered_pages")
      .update({ page_type: "other", page_type_reason: reason, last_checked_at: nowIso, updated_at: nowIso })
      .eq("id", discoveredPageId);

    if (error) {
      console.error("[watcher] markDiscoveredPageNotWatchable failed:", error.message);
    }
  } catch (error) {
    console.error("[watcher] markDiscoveredPageNotWatchable threw:", error);
  }
}
