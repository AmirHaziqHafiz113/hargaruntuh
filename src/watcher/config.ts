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
 * Hub-CPU-runaway follow-up (production: two consecutive "Exceeded CPU
 * Limit" ticks on the SAME watch page that had previously completed in
 * ~600ms — the page itself grew far noisier, e.g. a holiday mega-promo
 * layout with many more anchors than an ordinary deal hub).
 *
 * card-local-facts.ts's own anchor-with-body scan (ANCHOR_WITH_BODY_PATTERN)
 * is a materially more expensive regex than watch-page-links.ts's plain
 * href-only scan: it captures each anchor's own INNER HTML lazily up to its
 * closing `</a>`. Reusing MAX_LINKS_SCANNED_PER_WATCH_PAGE there bounded only
 * KEPT occurrences (after scope/resource/product-type filtering) — a page
 * dense with non-product anchors (nav, footer, social, ads, banners) could
 * make that loop call `.exec()` far more than MAX_LINKS_SCANNED_PER_WATCH_PAGE
 * times before ever collecting enough KEPT occurrences to stop, with each
 * attempt's lazy `[\s\S]*?` body capture able to scan arbitrarily far into
 * the remaining document whenever a nearby `</a>` isn't found (malformed/
 * unclosed anchors, or simply very large anchor bodies) — effectively
 * unbounded work in the worst case. This constant instead bounds the TOTAL
 * NUMBER OF MATCH ATTEMPTS (kept or not) that scan performs, mirroring
 * extractHrefs's own "the loop itself is what's bounded" posture — see
 * card-local-facts.ts's own scanProductAnchors() for where this applies.
 */
export const MAX_ANCHOR_SCANS_PER_WATCH_PAGE = 1500;

/**
 * Hub-CPU-runaway follow-up (paired with MAX_ANCHOR_SCANS_PER_WATCH_PAGE
 * above): bounds HOW FAR past an anchor's opening tag
 * ANCHOR_WITH_BODY_PATTERN's own lazy inner-HTML capture may scan looking
 * for that anchor's closing `</a>` — converting a per-attempt cost that
 * could otherwise be O(remaining document length) into a small, fixed
 * ceiling. Comfortably larger than CARD_TRAILING_LOOKAHEAD_CHARS (800,
 * card-local-facts.ts's own trailing-price-block lookahead) since a real
 * product card's own anchor body (an image + a short title) is typically a
 * few hundred characters at most; an anchor whose own opening-to-closing-tag
 * span exceeds this is either a false match (a nav mega-menu wrapped in one
 * giant anchor) or a malformed page — neither is a real product card worth
 * capturing at unbounded cost.
 */
export const MAX_ANCHOR_BODY_CHARS = 4000;

/**
 * Hub-CPU-runaway follow-up: an explicit, independent safety ceiling on how
 * much of a watch (deal/sale) page's own fetched HTML this pass will ever
 * attempt to extract signals from — on top of (never a replacement for)
 * DEFAULT_DISCOVERY_LIMITS.maxResponseBytes's own fetch-time byte cap
 * (2 MiB; safeFetchText already refuses to return a LARGER body at all).
 * This is a SEPARATE, smaller ceiling because byte size alone does not
 * predict CPU cost — a small-in-bytes but anchor/script-dense page can still
 * be expensive to scan. A page whose fetched text exceeds this is never
 * processed at all: see check-deal-watch-page.ts's own doc for the safe,
 * retry-eligible "error" outcome this produces (never a crash, never a
 * deal-state write, never a permanent "not_watchable" reclassification).
 */
export const MAX_WATCH_PAGE_HTML_CHARS = 1_500_000;

/**
 * Product-detail CPU-runaway follow-up: an INDEPENDENT safety ceiling for a
 * single product-DETAIL page fetch (inspect-candidate.ts), deliberately NOT
 * reused from MAX_WATCH_PAGE_HTML_CHARS above (a hub page and a product
 * page have different legitimate size profiles and different extraction
 * costs) — on top of (never a replacement for)
 * DEFAULT_DISCOVERY_LIMITS.maxResponseBytes's own fetch-time byte cap
 * (2 MiB). Production evidence: a periodic-recheck-triggered detail fetch
 * of a product page exceeded Worker CPU AFTER its hub-page check had
 * already completed cleanly, once the retailer's own product-detail markup
 * grew (a sitewide promotional campaign added more/larger embedded script
 * content). A detail page over this bound is never extracted at all —
 * inspectCandidateProductPage() returns null exactly as it already does for
 * any other unusable/unfetchable page (see that module's own doc): no
 * crash, no candidate created, no deal expired, no false price written,
 * eligible again on a later tick.
 */
export const MAX_PRODUCT_DETAIL_HTML_CHARS = 1_800_000;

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

/**
 * Generic Website Retailer discovery, Tier 3 (task Part A) — a retailer
 * with no deal hub AND no useful catalog page, but a sitemap exposing
 * valid product-detail URLs, gets a small, bounded ROTATING pool of those
 * product pages checked directly each tick (due-product-fallback-targets.ts
 * / run-due-product-fallback-targets.ts) — never "watch thousands of
 * products every minute" (task's own explicit instruction). Kept small and
 * SEPARATE from MAX_WATCH_PAGES_PER_TICK (scheduler/config.ts) so Tier 3
 * can never crowd out Tier 1/2 hub checks within the same scheduled
 * invocation; fair rotation across many product pages (and, in turn,
 * across many retailers sharing this same pass) comes from the due
 * query's own oldest-checked-first ordering — the same mechanism
 * due-watch-targets.ts already relies on for hub fairness, not a new one.
 */
export const MAX_PRODUCT_FALLBACK_TARGETS_PER_TICK = 3;

/**
 * Production bug fix (SenHeng reached 112 Watch Targets / SenQ reached 47):
 * a per-retailer cap on how many CONFIRMED/VALIDATED hub targets
 * (page_type IN ('sale','category') AND page_type_confidence=1 — see
 * due-watch-targets.ts's own doc for exactly what "validated" means)
 * participate in recurring scheduling at once — task section 3's own
 * suggested "~5-12". A source with more validated hubs than this still
 * keeps every row (nothing is ever deleted for being outside the cap —
 * task's own explicit instruction); only this many of its OLDEST-due ones
 * are ever selected as due in one query.
 */
export const MAX_ACTIVE_HUB_TARGETS_PER_SOURCE = 10;

/**
 * Same per-retailer bounding, applied to the Tier 3 rotating product-detail
 * pool (due-product-fallback-targets.ts) — a source's RAW discovered
 * product-page pool may be far larger (task: "a larger discovered pool may
 * exist"), but only this many of its own oldest-checked pages ever
 * participate in the per-tick fair rotation at once.
 */
export const MAX_ACTIVE_PRODUCT_TARGETS_PER_SOURCE = 12;

/**
 * How many raw, due-ordered candidate rows the Tier 1/2/3 due queries fetch
 * from the database BEFORE applying selectFairlyAcrossSources' per-source
 * cap + round-robin fairness (fair-source-rotation.ts) — a single bounded
 * query, never per-source pagination. Generous enough that even several
 * retailers each contributing their own MAX_ACTIVE_HUB_TARGETS_PER_SOURCE
 * (or MAX_ACTIVE_PRODUCT_TARGETS_PER_SOURCE) worth of rows comfortably fit
 * in one page, while staying a fixed, cheap, bounded read regardless of how
 * many retailers Cheapskit eventually has (task section 4: "scale to many
 * retailers").
 */
export const DUE_TARGET_CANDIDATE_POOL_SIZE = 300;
