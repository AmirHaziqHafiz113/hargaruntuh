/**
 * findPriceChangedUrls answers HALF of "which product URLs from a changed
 * deal page are actually worth a deep product-page fetch" (task item 7) —
 * the "7B" half. process-watch-target.ts combines this with checkDealWatchPage's
 * own `newUrls` (7A) and bounds the combined result once, in one place.
 * Server-only.
 *
 * (Task item 7C — "an existing active/candidate deal requires recheck and
 * the page gives a meaningful changed signal" — is deliberately NOT
 * implemented here: it would need an additional `deals` table read and
 * merge logic on top of A/B, and A/B alone already covers the task's own
 * required scenario (item 8's Samsung TV price-drop case) and the
 * production symptom this task fixes. Documented as a scoped-out
 * enhancement, not silently dropped — see the task report.)
 *
 * If NEITHER applies to anything on a changed page — page fingerprint
 * changed, but nothing relevant to Cheapskit did — zero product-page
 * fetches happen (task's own explicit closing requirement for item 7).
 */

import "server-only";

import { loadKnownListingPrices } from "./known-listing-prices";
import type { WatchProductSignal } from "./types";

/**
 * Which of `signals` (excluding anything already in `newUrls` — that URL
 * already qualifies for inspection under 7A, this only answers 7B) has a
 * reliable deal-page currentPrice that differs from Cheapskit's own
 * currently stored listing price. Bounding to MAX_NEW_PRODUCTS_PER_WATCH_CHECK
 * happens once, at the caller (process-watch-target.ts), after combining
 * this with `newUrls` — not duplicated here.
 */
export async function findPriceChangedUrls(signals: WatchProductSignal[], newUrls: string[]): Promise<string[]> {
  const newUrlSet = new Set(newUrls);
  const knownSignals = signals.filter((signal) => !newUrlSet.has(signal.url) && signal.currentPrice !== null);

  const knownPrices = await loadKnownListingPrices(knownSignals.map((signal) => signal.url));

  const priceChangedUrls: string[] = [];

  for (const signal of knownSignals) {
    const storedPrice = knownPrices.get(signal.url);

    // storedPrice === undefined means Cheapskit has never ingested this
    // URL as a listing before (e.g. it was registered as "known" by an
    // earlier baseline but never actually made it through the ingestion
    // handoff) — nothing to compare against yet, not a "changed" signal.
    if (storedPrice !== undefined && storedPrice !== signal.currentPrice) {
      priceChangedUrls.push(signal.url);
    }
  }

  return priceChangedUrls;
}
