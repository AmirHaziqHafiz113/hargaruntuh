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
 * product links.
 *
 * Was 200 (mirroring the discovery HTML-fallback cap), which turned out to
 * be a genuine PRODUCTION BUG, not just a conservative bound: `extractHrefs`
 * collects hrefs strictly in DOCUMENT ORDER and stops once this cap is hit,
 * so it scans the page's own header/mega-menu/footer chrome FIRST. A real
 * Senheng deal-hub fetch (`/hot-deals/`, ~715 KB) was confirmed to contain
 * 620 total `<a href>` elements, with the first product-card anchor only at
 * position 220 — every one of the page's 48 product links sat entirely
 * outside the 200-link window, so `extractDealPageProductLinks` (and, in
 * turn, `extractDealPageProductSignals`) returned zero every single time
 * regardless of what the deal hub actually contained. This is exactly the
 * false-negative diagnosed as "NO_PRODUCT_COLLECTION" by the Watch
 * Diagnostic even though independent inspection of the same HTML showed
 * many ordinary product cards.
 *
 * Raised well above that real observed count (620 anchors) so a large
 * retailer nav no longer starves the scan before it ever reaches the
 * page's actual product grid — still a hard, bounded cap (not unbounded),
 * consistent with this module's own "each execution does tiny bounded
 * work" policy; a full regex pass over a response this size (bounded
 * separately by DEFAULT_DISCOVERY_LIMITS.maxResponseBytes) costs low
 * single-digit milliseconds, so there is no performance reason to keep
 * this number small.
 */
export const MAX_LINKS_SCANNED_PER_WATCH_PAGE = 1500;

/**
 * Bounded fallback for a price-hidden deal hub (task: "discount-delta
 * triggering"): a real deal hub like Senheng's /hot-deals/ exposes NO
 * parseable card-local current/reference price at all, only a "-NN%"
 * badge — so "same URL, same discountPercent, but the absolute price
 * changed" is a real gap neither the fingerprint nor discount-delta
 * detection can ever see. Each watch-page check additionally rechecks a
 * SMALL rotating subset of this specific hub's OWN already-known products
 * (periodic-recheck.ts) — never the old 50-page batch catalogue crawler,
 * and never every product on the page (that would just be
 * MAX_NEW_PRODUCTS_PER_WATCH_CHECK's job under a different name). Kept
 * deliberately small: 3 detail-page fetches is a trivial addition to one
 * watch-page check's own bounded work, while still guaranteeing every
 * deal-hub product eventually gets refreshed (see
 * selectPeriodicRecheckCandidates's own doc for the rotation guarantee).
 */
export const MAX_DEAL_PRODUCT_RECHECKS_PER_TICK = 3;
