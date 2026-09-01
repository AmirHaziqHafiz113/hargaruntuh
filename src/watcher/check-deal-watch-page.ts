/**
 * checkDealWatchPage — the generic watch-page snapshot service (task item
 * 2), usable by any web-crawl retailer (Senheng included, never a
 * Senheng-specific parser). Server-only.
 *
 * Change-first behavior (task item 3):
 *   1. Fetch the watch page via the EXISTING safeFetchText (the same
 *      SSRF-resistant fetch discovery/collector already use — no second
 *      fetch path). No anti-bot bypass of any kind: a blocked/429/403
 *      response is just a normal fetch failure, handled like any other.
 *   2. Extract its product links (watch-page-links.ts) and compute a
 *      deterministic fingerprint from them (fingerprint.ts).
 *   3. FIRST-EVER check (no prior snapshot row, or the row genuinely has
 *      never been fingerprinted): register every currently found product
 *      link as the BASELINE — persist the fingerprint, but report ZERO new
 *      candidates. See WatchPageCheckResult's own doc for why this matters
 *      (a brand-new watch target's entire existing lineup must never look
 *      like a sudden wave of new deals).
 *   4. Unchanged fingerprint (not first-ever): update `last_checked_at`
 *      only, return `unchanged` — no product page is ever fetched.
 *   5. Changed fingerprint (not first-ever): persist the new fingerprint/
 *      last-changed timestamp, diff the extracted links against every URL
 *      already known for this source, register the genuinely NEW ones,
 *      and return them as candidates — never the full link set, never a
 *      re-fetch of an already-known product.
 *
 * Failure isolation (task item 6): a fetch failure (403/429/timeout/
 * network) or a snapshot-lookup failure returns `status: "error"` BEFORE
 * any snapshot write — the previously stored fingerprint/last-changed
 * timestamp are left completely untouched, this is never treated as a
 * change, and the caller is expected to simply move on to the next target
 * and retry this one on its next due check. The whole function is wrapped
 * in a top-level try/catch so an unexpected parsing error can never
 * escape and abort a caller's loop over multiple targets.
 */

import "server-only";

import { DEFAULT_DISCOVERY_LIMITS } from "@/ingestion/adapters/web-crawl/discovery/config";
import { safeFetchText, type FetchBudget } from "@/ingestion/adapters/web-crawl/discovery/fetch";

import { MAX_NEW_PRODUCTS_PER_WATCH_CHECK } from "./config";
import { computeWatchFingerprint } from "./fingerprint";
import type { DealWatchRetailerContext, WatchPageCheckResult, WatchTarget } from "./types";
import { extractDealPageProductLinks } from "./watch-page-links";
import { loadKnownProductUrls, loadWatchSnapshot, registerNewProductLinks, saveWatchSnapshot } from "./watch-page-repository";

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
      // Covers 403/429/timeout/network failures alike — safeFetchText's own
      // reason vocabulary already distinguishes them for logging; none of
      // them is ever retried differently here or bypassed in any way.
      return { status: "error", watchUrl: target.normalizedUrl, reason: fetchResult.reason };
    }

    const links = extractDealPageProductLinks(fetchResult.text, target.normalizedUrl, context.hostname);
    const fingerprint = computeWatchFingerprint(links);

    const lookup = await loadWatchSnapshot(target.discoveredPageId);

    if (lookup.status === "error") {
      // A snapshot we cannot safely compare against — never guess. No
      // snapshot write happens, so the last GOOD fingerprint (if any) stays
      // exactly as it was.
      return { status: "error", watchUrl: target.normalizedUrl, reason: "snapshot_lookup_failed" };
    }

    if (lookup.snapshot === null) {
      // First-ever check: establish the baseline. Every link found right
      // now is already-known inventory, not a delta — see this module's
      // own doc and WatchPageCheckResult's "baseline" variant.
      if (links.length > 0) {
        await registerNewProductLinks(context.dataSourceId, context.hostname, target.normalizedUrl, links);
      }

      await saveWatchSnapshot(target.discoveredPageId, { fingerprint, changed: true });

      return { status: "baseline", watchUrl: target.normalizedUrl, productCount: links.length };
    }

    const changed = lookup.snapshot.fingerprint !== fingerprint;

    await saveWatchSnapshot(target.discoveredPageId, { fingerprint, changed });

    if (!changed) {
      // Do NOT inspect individual products — task item 3's own explicit rule.
      return { status: "unchanged", watchUrl: target.normalizedUrl };
    }

    if (links.length === 0) {
      return { status: "changed", watchUrl: target.normalizedUrl, newProductUrls: [] };
    }

    const known = await loadKnownProductUrls(context.dataSourceId, links);
    const newUrls = links.filter((url) => !known.has(url)).slice(0, MAX_NEW_PRODUCTS_PER_WATCH_CHECK);

    if (newUrls.length > 0) {
      await registerNewProductLinks(context.dataSourceId, context.hostname, target.normalizedUrl, newUrls);
    }

    return { status: "changed", watchUrl: target.normalizedUrl, newProductUrls: newUrls };
  } catch (error) {
    console.error("[watcher] checkDealWatchPage threw unexpectedly:", error);

    return { status: "error", watchUrl: target.normalizedUrl, reason: "unexpected_error" };
  }
}
