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
 *      last-changed timestamp, then compute THREE deltas against
 *      Cheapskit's own existing state — newUrls (task 7A, vs. every URL
 *      already known for this source), priceChangedUrls (task 7B, vs.
 *      Cheapskit's own currently stored listing price —
 *      determine-inspection-targets.ts), and removedUrls (task 11,
 *      informational only, vs. this specific page's own prior
 *      `discovered_from` membership).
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
import { safeFetchText, type FetchBudget } from "@/ingestion/adapters/web-crawl/discovery/fetch";

import { assessDealWatchTarget } from "./assess-watch-target";
import { findPriceChangedUrls } from "./determine-inspection-targets";
import { computeProductStateFingerprint, isCurrentFingerprintVersion } from "./fingerprint";
import { extractDealPageProductSignals } from "./product-card-extractor";
import type { DealWatchRetailerContext, WatchPageCheckResult, WatchTarget } from "./types";
import {
  loadKnownProductUrls,
  loadProductUrlsDiscoveredFrom,
  loadWatchSnapshot,
  markDiscoveredPageNotWatchable,
  registerNewProductLinks,
  saveWatchSnapshot,
} from "./watch-page-repository";

export async function checkDealWatchPage(
  context: DealWatchRetailerContext,
  target: WatchTarget
): Promise<WatchPageCheckResult> {
  try {
    const budget: FetchBudget = { remaining: 1 };

    const fetchResult = await safeFetchText({
      url: target.normalizedUrl,
      scopeHostname: context.hostname,
      acceptedContentTypes: ["text/html", "application/xhtml+xml"],
      budget,
      timeoutMs: DEFAULT_DISCOVERY_LIMITS.requestTimeoutMs,
      maxRedirects: DEFAULT_DISCOVERY_LIMITS.maxRedirects,
      maxResponseBytes: DEFAULT_DISCOVERY_LIMITS.maxResponseBytes,
    });

    if (!fetchResult.ok) {
      return { status: "error", watchUrl: target.normalizedUrl, reason: fetchResult.reason };
    }

    const { signals, productLinkCount, structuredProductCount } = extractDealPageProductSignals(
      fetchResult.text,
      target.normalizedUrl,
      context.hostname
    );

    let pathname = "/";

    try {
      pathname = new URL(target.normalizedUrl).pathname;
    } catch {
      // Unreachable: target.normalizedUrl already passed discovery's own
      // URL safety normalization before ever becoming a watch target.
    }

    const assessment = assessDealWatchTarget({ pathname, productLinkCount, structuredProductCount });

    if (!assessment.watchable) {
      await markDiscoveredPageNotWatchable(target.discoveredPageId, assessment.reason);

      return { status: "not_watchable", watchUrl: target.normalizedUrl, reason: assessment.reason };
    }

    const fingerprint = computeProductStateFingerprint(signals);

    const lookup = await loadWatchSnapshot(target.discoveredPageId);

    if (lookup.status === "error") {
      // A snapshot we cannot safely compare against — never guess. No
      // snapshot write happens, so the last GOOD fingerprint (if any) stays
      // exactly as it was.
      return { status: "error", watchUrl: target.normalizedUrl, reason: "snapshot_lookup_failed" };
    }

    const isBaseline = lookup.snapshot === null || !isCurrentFingerprintVersion(lookup.snapshot.fingerprint);

    if (isBaseline) {
      // First-ever check, OR a stored fingerprint from an older algorithm
      // version (task item 6) — either way, every signal found right now
      // is already-known inventory, not a delta.
      if (signals.length > 0) {
        await registerNewProductLinks(context.dataSourceId, context.hostname, target.normalizedUrl, signals.map((s) => s.url));
      }

      await saveWatchSnapshot(target.discoveredPageId, { fingerprint, changed: true });

      return { status: "baseline", watchUrl: target.normalizedUrl, productsSeen: signals.length };
    }

    // isBaseline is false, so lookup.snapshot is non-null here.
    const changed = lookup.snapshot!.fingerprint !== fingerprint;

    await saveWatchSnapshot(target.discoveredPageId, { fingerprint, changed });

    if (!changed) {
      // Do NOT inspect individual products — task item 3's own explicit rule.
      return { status: "unchanged", watchUrl: target.normalizedUrl, productsSeen: signals.length };
    }

    const currentUrls = signals.map((s) => s.url);

    // Loaded BEFORE registering this check's new URLs below, so it reflects
    // what this specific page showed as of the LAST check, not this one.
    const previouslyOnThisHub = await loadProductUrlsDiscoveredFrom(context.dataSourceId, target.normalizedUrl);

    const knownAnywhereForSource =
      currentUrls.length > 0 ? await loadKnownProductUrls(context.dataSourceId, currentUrls) : new Set<string>();
    const newUrls = currentUrls.filter((url) => !knownAnywhereForSource.has(url));
    const removedUrls = Array.from(previouslyOnThisHub).filter((url) => !currentUrls.includes(url));

    const priceChangedUrls = await findPriceChangedUrls(signals, newUrls);

    if (newUrls.length > 0) {
      await registerNewProductLinks(context.dataSourceId, context.hostname, target.normalizedUrl, newUrls);
    }

    return {
      status: "changed",
      watchUrl: target.normalizedUrl,
      productsSeen: signals.length,
      newUrls,
      priceChangedUrls,
      removedUrls,
    };
  } catch (error) {
    console.error("[watcher] checkDealWatchPage threw unexpectedly:", error);

    return { status: "error", watchUrl: target.normalizedUrl, reason: "unexpected_error" };
  }
}
