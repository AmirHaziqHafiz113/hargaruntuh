/**
 * Central, hard-coded deal-watcher tuning constants (task item 11:
 * "Centralize watcher interval policy"). No database, no env vars — every
 * other watcher module imports these rather than restating them.
 *
 * Deliberately conservative for this MVP foundation — the architecture
 * (a per-source, per-watch-page interval check, bounded per-execution work)
 * is what allows these numbers to change later without a redesign, not a
 * promise that these exact values are final.
 */

/**
 * Minimum seconds between two checks of the SAME watch (deal/sale/
 * clearance) page — conceptual for this foundation task (nothing here is
 * wired into a live scheduler tick yet, see run-deal-watch-check.ts's own
 * doc). NOT 10 seconds (task's own explicit "do not implement 10-second
 * polling" instruction) — 60s is a conservative starting cadence for a
 * page that changes at most a few times a day in practice, while staying
 * far more responsive than the batch collector's own effectively-hours
 * cadence.
 */
export const WATCH_PAGE_MIN_INTERVAL_SECONDS = 60;

/**
 * Bounded work per watch-page check (task item 13: "each execution should
 * do tiny bounded work"). Even if a changed deal page contains many more
 * new product links than this, only this many are ever fetched/inspected
 * in one checkDealWatchPage()-driven pass — the rest simply remain
 * candidates for the NEXT check (they stay "new" until either fetched or
 * no longer present on the page).
 */
export const MAX_NEW_PRODUCTS_PER_WATCH_CHECK = 10;

/**
 * Upper bound on how many `<a href>` values one watch-page fetch scans for
 * product links — mirrors the existing discovery HTML-fallback cap
 * (DEFAULT_DISCOVERY_LIMITS.maxLinksPerHtmlPage in
 * src/ingestion/adapters/web-crawl/discovery/config.ts) rather than
 * inventing a different number; kept as its own constant here (not
 * imported from that config) because a deal page's own PURPOSE is
 * different (an already-curated deal listing, not a general link
 * fallback) — reusing the exact number, not the constant, still leaves
 * that config free to change for discovery's own reasons independently.
 */
export const MAX_LINKS_SCANNED_PER_WATCH_PAGE = 200;
