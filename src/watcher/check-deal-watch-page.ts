/**
 * checkDealWatchPage — the generic watch-page snapshot service (task item
 * 2/5), usable by any web-crawl retailer (Senheng included, never a
 * Senheng-specific parser). Server-only.
 *
 * V2 flow ("WATCHER V2 — qualified deal hubs + product-card change
 * detection"):
 *   1. Fetch the watch page via the EXISTING safeFetchText. No anti-bot
 *      bypass of any kind: a blocked/429/403 response is just a normal
 *      fetch failure, handled like any other.
 *   2. Extract its product-card signals (product-card-extractor.ts).
 *   3. QUALIFY the page (assessDealWatchTarget.ts) — task's own "sale page
 *      != watch target": a page that structurally reads as informational
 *      (terms/guide/FAQ/campaign copy with no real product collection) is
 *      flipped from `page_type = 'sale'` to `'other'` and never selected
 *      as a watch target again (due-watch-targets.ts's own query already
 *      only ever looks at `page_type = 'sale'`). Reported once, as
 *      `"not_watchable"`, at the check that discovers it.
 *   4. FIRST-EVER check under the current fingerprint algorithm version
 *      (no prior snapshot, OR a stored fingerprint from an older version —
 *      e.g. V1's link-only algorithm): register every current product-card
 *      signal as the BASELINE, persist the v2 fingerprint, report ZERO new
 *      candidates. See WatchPageCheckResult's own doc for why (never a
 *      sudden wave of "new" deals, never a re-baseline storm just because
 *      the fingerprint algorithm changed).
 *   5. Unchanged fingerprint (not baseline): update `last_checked_at`
 *      only, return `unchanged` — no product page is ever fetched.
 *   6. Changed fingerprint (not baseline): persist the new fingerprint/
 *      last-changed timestamp, then compute FOUR deltas against
 *      Cheapskit's own existing state — newUrls (task 7A, vs. every URL
 *      already known for this source), priceChangedUrls (task 7B, vs.
 *      Cheapskit's own currently stored listing price —
 *      determine-inspection-targets.ts), discountChangedUrls (task 7C, v3:
 *      vs. this exact product's own LAST observed card-local discount% —
 *      watch-page-repository.ts's watch_last_discount_percent column, the
 *      fix for a deal hub with no parseable card price at all, e.g.
 *      Senheng's real /hot-deals/), and removedUrls (task 11, informational
 *      only, vs. this specific page's own prior `discovered_from`
 *      membership).
 *
 * Failure isolation (unchanged from V1): a fetch failure (403/429/timeout/
 * network) or a snapshot-lookup failure returns `status: "error"` BEFORE
 * any snapshot write — the previously stored fingerprint/last-changed
 * timestamp are left completely untouched, this is never treated as a
 * change, and the caller simply moves on and retries this target on its
 * next due check. The whole function is wrapped in a top-level try/catch
 * so an unexpected parsing error can never escape and abort a caller's
 * loop over multiple targets.
 */

import "server-only";

import { DEFAULT_DISCOVERY_LIMITS } from "@/ingestion/adapters/web-crawl/discovery/config";
import { createSingleFetchBudget, safeFetchText, type FetchBudget } from "@/ingestion/adapters/web-crawl/discovery/fetch";

import { assessDealWatchTarget } from "./assess-watch-target";
import { MAX_WATCH_PAGE_HTML_CHARS } from "./config";
import { findPriceChangedUrls } from "./determine-inspection-targets";
import { computeProductStateFingerprint, isCurrentFingerprintVersion } from "./fingerprint";
import { extractDealPageProductSignals } from "./product-card-extractor";
import type { DealWatchRetailerContext, WatchPageCheckResult, WatchProductSignal, WatchTarget } from "./types";
import {
  loadKnownDiscountPercents,
  loadKnownProductUrls,
  loadProductUrlsDiscoveredFrom,
  loadWatchSnapshot,
  markDiscoveredPageNotWatchable,
  markWatchPageCheckFailed,
  registerNewProductLinks,
  saveKnownDiscountPercents,
  saveWatchSnapshot,
} from "./watch-page-repository";

/** Write-through for card-local-facts.ts's own discountPercent signal — see watch-page-repository.ts's own doc for why this happens on baseline/changed only, never on unchanged. */
function discountEntriesFrom(signals: WatchProductSignal[]): Array<{ url: string; discountPercent: number }> {
  return signals
    .filter((signal): signal is WatchProductSignal & { discountPercent: number } => signal.discountPercent !== null)
    .map((signal) => ({ url: signal.url, discountPercent: signal.discountPercent }));
}

/**
 * Hub-CPU-runaway follow-up (production-diagnosis): bounded, per-phase
 * timing for ONE watch-page check — never full HTML, never secrets, one
 * concise line per check so the NEXT CPU issue can be located from logs
 * alone. `dbMs` sums every awaited Supabase call this check made (snapshot
 * lookup/save, discount/URL lookups, link registration) rather than
 * instrumenting each individually, keeping this additive and low-risk.
 * Fields the check never reached (an early return) are simply omitted.
 */
interface WatchPagePhaseTimings {
  fetchMs?: number;
  signalExtractionMs?: number;
  fingerprintMs?: number;
  dbMs: number;
  totalMs: number;
}

function logPhaseTimings(watchUrl: string, outcome: string, timings: WatchPagePhaseTimings): void {
  console.log(
    `[watch-page-phase] url=${watchUrl} outcome=${outcome} fetchMs=${timings.fetchMs ?? "-"} signalExtractionMs=${timings.signalExtractionMs ?? "-"} fingerprintMs=${timings.fingerprintMs ?? "-"} dbMs=${timings.dbMs} totalMs=${timings.totalMs}`
  );
}

/**
 * Hub-CPU-runaway follow-up (production: the Worker was killed for
 * "Exceeded CPU Limit" with NO `[watch-page-phase]` completion log at all —
 * proof the kill happens mid-function, before that log's own `finish()` call
 * could ever run). `logPhaseTimings` above is USELESS for locating a kill
 * like that: it only ever logs once execution has already finished. These
 * breadcrumbs are the fix — one tiny, synchronous `console.log` at each
 * major step BOUNDARY, so the LAST one to appear in production logs before
 * a kill tells us exactly which stage started but never completed. Bounded
 * metadata only (url/lengths/counts) — never HTML, never secrets, never a
 * payload dump.
 */
function logStep(step: string, url: string, extra?: Record<string, number>): void {
  const extraFields = extra ? Object.entries(extra).map(([key, value]) => `${key}=${value}`).join(" ") : "";

  console.log(`[watch-page-step] step=${step} url=${url}${extraFields ? ` ${extraFields}` : ""}`);
}

/**
 * Per-DB-operation breadcrumb follow-up (production: the coarse db_start/
 * db_done bracket around timedDb() below covers UP TO EIGHT separate
 * sequential Supabase calls on the "changed" branch — loadWatchSnapshot,
 * saveWatchSnapshot, loadProductUrlsDiscoveredFrom, loadKnownProductUrls,
 * findPriceChangedUrls, loadKnownDiscountPercents, registerNewProductLinks,
 * saveKnownDiscountPercents — so a kill anywhere in that bracket gave no way
 * to tell WHICH of the eight was in flight. This replaces that single
 * bracket with a start/done pair around EACH individual operation, named
 * after the real function actually being called (never a made-up label).
 */
function logDbStep(step: "start" | "done", operation: string, url: string, ms?: number): void {
  console.log(`[watch-db-step] step=${operation}_${step} url=${url}${ms !== undefined ? ` ms=${ms}` : ""}`);
}

export async function checkDealWatchPage(
  context: DealWatchRetailerContext,
  target: WatchTarget
): Promise<WatchPageCheckResult> {
  const checkStartedAt = Date.now();
  const timings: WatchPagePhaseTimings = { dbMs: 0, totalMs: 0 };

  async function timedDb<T>(operation: string, work: () => Promise<T>): Promise<T> {
    const startedAt = Date.now();

    logDbStep("start", operation, target.normalizedUrl);

    try {
      return await work();
    } finally {
      const ms = Date.now() - startedAt;

      timings.dbMs += ms;
      logDbStep("done", operation, target.normalizedUrl, ms);
    }
  }

  function finish(outcome: string, result: WatchPageCheckResult): WatchPageCheckResult {
    timings.totalMs = Date.now() - checkStartedAt;
    logPhaseTimings(target.normalizedUrl, outcome, timings);

    return result;
  }

  try {
    const budget: FetchBudget = createSingleFetchBudget(DEFAULT_DISCOVERY_LIMITS.maxRedirects);
    const fetchStartedAt = Date.now();

    logStep("fetch_start", target.normalizedUrl);

    const fetchResult = await safeFetchText({
      url: target.normalizedUrl,
      scopeHostname: context.hostname,
      acceptedContentTypes: ["text/html", "application/xhtml+xml"],
      budget,
      timeoutMs: DEFAULT_DISCOVERY_LIMITS.requestTimeoutMs,
      maxRedirects: DEFAULT_DISCOVERY_LIMITS.maxRedirects,
      maxResponseBytes: DEFAULT_DISCOVERY_LIMITS.maxResponseBytes,
      operation: "watch_page",
    });

    timings.fetchMs = Date.now() - fetchStartedAt;

    if (!fetchResult.ok) {
      // Backoff (Part 17): still advance last_checked_at so a persistently
      // failing target falls back to normal cadence instead of being
      // retried on literally the next tick, forever — see
      // markWatchPageCheckFailed's own doc. Never touches
      // watch_fingerprint/watch_last_changed_at.
      await timedDb("mark_watch_page_check_failed", () => markWatchPageCheckFailed(target.discoveredPageId));

      return finish("error", { status: "error", watchUrl: target.normalizedUrl, reason: fetchResult.reason });
    }

    logStep("fetch_done", target.normalizedUrl, { contentLength: fetchResult.text.length });

    // Hub-CPU-runaway follow-up: an explicit, independent ceiling on top of
    // (never a replacement for) safeFetchText's own maxResponseBytes byte
    // cap — see MAX_WATCH_PAGE_HTML_CHARS's own doc for why byte size alone
    // does not predict CPU cost. A page over this is never extracted at
    // all: safe, retry-eligible "error" outcome, no crash, no snapshot
    // write, no deal-state write, no permanent reclassification. Only
    // bounded metadata is logged — never the HTML itself.
    if (fetchResult.text.length > MAX_WATCH_PAGE_HTML_CHARS) {
      console.warn("[watcher] watch page exceeds safe processing bound", {
        url: target.normalizedUrl,
        contentLength: fetchResult.text.length,
        maxChars: MAX_WATCH_PAGE_HTML_CHARS,
        reason: "watch_page_too_large",
      });

      await timedDb("mark_watch_page_check_failed", () => markWatchPageCheckFailed(target.discoveredPageId));

      return finish("error", { status: "error", watchUrl: target.normalizedUrl, reason: "watch_page_too_large" });
    }

    const signalExtractionStartedAt = Date.now();

    logStep("extract_start", target.normalizedUrl, { contentLength: fetchResult.text.length });

    const { signals, productLinkCount, structuredProductCount } = extractDealPageProductSignals(
      fetchResult.text,
      target.normalizedUrl,
      context.hostname
    );

    timings.signalExtractionMs = Date.now() - signalExtractionStartedAt;

    logStep("extract_done", target.normalizedUrl, { productsSeen: signals.length, productLinkCount, structuredProductCount });

    let pathname = "/";

    try {
      pathname = new URL(target.normalizedUrl).pathname;
    } catch {
      // Unreachable: target.normalizedUrl already passed discovery's own
      // URL safety normalization before ever becoming a watch target.
    }

    const assessment = assessDealWatchTarget({ pathname, productLinkCount, structuredProductCount });

    if (!assessment.watchable) {
      await timedDb("mark_discovered_page_not_watchable", () => markDiscoveredPageNotWatchable(target.discoveredPageId, assessment.reason));

      return finish("not_watchable", { status: "not_watchable", watchUrl: target.normalizedUrl, reason: assessment.reason });
    }

    const fingerprintStartedAt = Date.now();
    const fingerprint = computeProductStateFingerprint(signals);

    timings.fingerprintMs = Date.now() - fingerprintStartedAt;

    logStep("fingerprint_done", target.normalizedUrl);

    const lookup = await timedDb("load_watch_snapshot", () => loadWatchSnapshot(target.discoveredPageId));

    if (lookup.status === "error") {
      // A snapshot we cannot safely compare against — never guess. No
      // snapshot write happens (fingerprint/last-changed stay exactly as
      // they were), but last_checked_at still advances (Part 17 backoff —
      // see markWatchPageCheckFailed's own doc) so a persistent read
      // failure doesn't get retried every single tick either.
      await timedDb("mark_watch_page_check_failed", () => markWatchPageCheckFailed(target.discoveredPageId));

      return finish("error", { status: "error", watchUrl: target.normalizedUrl, reason: "snapshot_lookup_failed" });
    }

    const isBaseline = lookup.snapshot === null || !isCurrentFingerprintVersion(lookup.snapshot.fingerprint);

    if (isBaseline) {
      // First-ever check, OR a stored fingerprint from an older algorithm
      // version (task item 6) — either way, every signal found right now
      // is already-known inventory, not a delta.
      if (signals.length > 0) {
        await timedDb("register_new_product_links", () =>
          registerNewProductLinks(context.dataSourceId, context.hostname, target.normalizedUrl, signals.map((s) => s.url))
        );
        await timedDb("save_known_discount_percents", () => saveKnownDiscountPercents(context.dataSourceId, discountEntriesFrom(signals)));
      }

      await timedDb("save_watch_snapshot", () => saveWatchSnapshot(target.discoveredPageId, { fingerprint, changed: true }));

      return finish("baseline", { status: "baseline", watchUrl: target.normalizedUrl, productsSeen: signals.length });
    }

    // isBaseline is false, so lookup.snapshot is non-null here.
    const changed = lookup.snapshot!.fingerprint !== fingerprint;

    await timedDb("save_watch_snapshot", () => saveWatchSnapshot(target.discoveredPageId, { fingerprint, changed }));

    if (!changed) {
      // Do NOT inspect individual products — task item 3's own explicit rule.
      return finish("unchanged", { status: "unchanged", watchUrl: target.normalizedUrl, productsSeen: signals.length });
    }

    const currentUrls = signals.map((s) => s.url);

    // Loaded BEFORE registering this check's new URLs below, so it reflects
    // what this specific page showed as of the LAST check, not this one.
    const previouslyOnThisHub = await timedDb("load_product_urls_discovered_from", () =>
      loadProductUrlsDiscoveredFrom(context.dataSourceId, target.normalizedUrl)
    );

    const knownAnywhereForSource =
      currentUrls.length > 0
        ? await timedDb("load_known_product_urls", () => loadKnownProductUrls(context.dataSourceId, currentUrls))
        : new Set<string>();
    const newUrls = currentUrls.filter((url) => !knownAnywhereForSource.has(url));
    const removedUrls = Array.from(previouslyOnThisHub).filter((url) => !currentUrls.includes(url));

    const priceChangedUrls = await timedDb("find_price_changed_urls", () => findPriceChangedUrls(signals, newUrls));

    // task item 7C: known (not new), still-present signals whose
    // card-local discountPercent differs from the LAST observed value for
    // that exact product — the fix for a price-hidden deal hub (Senheng's
    // real cards: currentPrice/referencePrice are always null, so 7B alone
    // can never fire there). Loaded BEFORE the write-through below, so the
    // comparison is always against the PRIOR check's value, never this
    // one's own just-written value.
    const newUrlSet = new Set(newUrls);
    const knownDiscountSignals = signals.filter((signal) => !newUrlSet.has(signal.url) && signal.discountPercent !== null);
    const priorDiscounts =
      knownDiscountSignals.length > 0
        ? await timedDb("load_known_discount_percents", () =>
            loadKnownDiscountPercents(context.dataSourceId, knownDiscountSignals.map((signal) => signal.url))
          )
        : new Map<string, number>();

    const discountChangedUrls = knownDiscountSignals
      .filter((signal) => {
        const prior = priorDiscounts.get(signal.url);

        // prior === undefined means never observed with a discount before
        // (or no discovered_pages row yet) — nothing to compare against,
        // same "not a change" posture findPriceChangedUrls already applies.
        return prior !== undefined && prior !== signal.discountPercent;
      })
      .map((signal) => signal.url);

    if (newUrls.length > 0) {
      await timedDb("register_new_product_links", () =>
        registerNewProductLinks(context.dataSourceId, context.hostname, target.normalizedUrl, newUrls)
      );
    }

    // Write-through AFTER the comparison above, for every current signal
    // with a parseable discount — keeps both the next check's comparison
    // AND the periodic-recheck "largest discount" priority (periodic-recheck.ts)
    // fresh.
    await timedDb("save_known_discount_percents", () => saveKnownDiscountPercents(context.dataSourceId, discountEntriesFrom(signals)));

    return finish("changed", {
      status: "changed",
      watchUrl: target.normalizedUrl,
      productsSeen: signals.length,
      newUrls,
      priceChangedUrls,
      discountChangedUrls,
      removedUrls,
    });
  } catch (error) {
    console.error("[watcher] checkDealWatchPage threw unexpectedly:", error);

    // Best-effort — markWatchPageCheckFailed already catches/logs its own
    // failures internally and never throws, so this can't mask the
    // original error above.
    await timedDb("mark_watch_page_check_failed", () => markWatchPageCheckFailed(target.discoveredPageId));

    return finish("error", { status: "error", watchUrl: target.normalizedUrl, reason: "unexpected_error" });
  }
}
