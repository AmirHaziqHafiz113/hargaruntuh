/**
 * processOneWatchTarget — the per-TARGET (one watch page) unit of work:
 *
 *   checkDealWatchPage() -> (when "changed") inspect each new/price-
 *   changed/discount-changed product link -> (when "changed" or
 *   "unchanged") optionally recheck a small rotating subset of this hub's
 *   own already-known products -> passesCheapDealFilter() ->
 *   DealJudge.evaluate() -> collect qualifying listings ->
 *   handOffDealWatchCandidates()
 *
 * Extracted out of run-deal-watch-check.ts (the per-SOURCE orchestrator,
 * which loops this over every watch page for one retailer) so the
 * scheduler's own cross-source, due-order pass
 * (src/operations/scheduler/run-due-deal-watch-pages.ts) can drive
 * individual due targets directly, in due order, across DIFFERENT
 * retailers within one shared per-tick budget — see that module's own doc
 * for why per-source looping alone would not respect a global due-order.
 *
 * `"baseline"` and `"not_watchable"` checkDealWatchPage() results do NO
 * further work here at all (task item 5: a baseline must never look like a
 * wave of new deals; a not-watchable page is never inspected). `"changed"`
 * additionally inspects its explicit deltas (task item 7A/7B/7C), never a
 * full re-scan of every product on the page. PERIODIC RECHECK (task:
 * "discount-delta triggering for price-hidden deal hubs", item 4) is the
 * one exception to "only changed pages get inspected": it runs on BOTH
 * `"changed"` and `"unchanged"` checks, because its entire purpose is
 * catching a silent absolute-price change that a price-hidden deal hub
 * (Senheng's real cards: currentPrice/referencePrice/discountPercent can
 * all stay byte-identical while the underlying price moves) can leave the
 * v3 fingerprint completely unable to detect on its own.
 */

import "server-only";

import { calculateMerchandisingPriority } from "@/deals/merchandising-priority";
import type { NormalizedListing } from "@/ingestion/types";

import { checkDealWatchPage } from "./check-deal-watch-page";
import { MAX_DEAL_PRODUCT_RECHECKS_PER_TICK, MAX_NEW_PRODUCTS_PER_WATCH_CHECK } from "./config";
import { passesCheapDealFilter } from "./deal-filter";
import { inspectCandidateProductPage } from "./inspect-candidate";
import { loadDealHubProductRecheckCandidates } from "./periodic-recheck-repository";
import { selectPeriodicRecheckCandidates } from "./periodic-recheck";
import type { DealJudge, DealJudgeVerdictLabel, DealWatchRetailerContext, WatchPageCheckResult, WatchTarget } from "./types";

export interface ProcessWatchTargetResult {
  checkResult: WatchPageCheckResult;
  candidatesInspected: number;
  candidatesFilteredOut: number;
  /** Of candidatesInspected, how many were selected via the BOUNDED PERIODIC RECHECK fallback (task item 4/6) rather than an explicit new/price/discount delta — always <= MAX_DEAL_PRODUCT_RECHECKS_PER_TICK. */
  periodicRechecks: number;
  judged: Record<DealJudgeVerdictLabel, number>;
  handedOffListings: NormalizedListing[];
}

function emptyJudgedCounts(): Record<DealJudgeVerdictLabel, number> {
  return { IGNORE: 0, WATCH: 0, STRONG_DEAL: 0 };
}

/**
 * Fetch + deterministic filter + judge + (maybe) collect for ONE candidate
 * URL — the exact same pipeline for a delta-triggered URL and a
 * periodic-recheck URL; the only thing that differs between them is HOW
 * the URL was selected, never what happens to it once selected.
 * discountPercent is used ONLY as a trigger upstream of this function — it
 * plays no role here at all: `filter`/`verdict`/the listing handed off are
 * built entirely from the candidate's OWN detail-page extraction (task
 * item 3: "DiscountPercent is only a TRIGGER... existing truth remains
 * detail-page current price -> observed history -> candidate ->
 * verification -> active").
 */
async function inspectFilterJudgeAndCollect(
  url: string,
  context: DealWatchRetailerContext,
  watchUrl: string,
  judge: DealJudge,
  result: ProcessWatchTargetResult
): Promise<void> {
  const candidate = await inspectCandidateProductPage(url, context, watchUrl);

  if (!candidate) {
    return;
  }

  result.candidatesInspected += 1;

  const filter = passesCheapDealFilter({ currentPrice: candidate.currentPrice, referencePrice: candidate.referencePrice });

  if (!filter.passes) {
    result.candidatesFilteredOut += 1;
    return;
  }

  if (!candidate.listing) {
    // A trustworthy discount SIGNAL but no valid, price-observable
    // NormalizedListing to actually ingest — nothing safe to hand off.
    return;
  }

  const affiliateAvailable = Boolean(candidate.listing.affiliateUrl);

  const verdict = await judge.evaluate({
    product: {
      externalProductId: candidate.externalProductId,
      title: candidate.title,
      productUrl: candidate.productUrl,
      brand: candidate.brand,
    },
    // Non-null: guaranteed by filter.passes above.
    currentPrice: candidate.currentPrice as number,
    referencePrice: candidate.referencePrice as number,
    discountPercent: filter.discountPercent as number,
    savingsAmount: filter.savingsAmount as number,
    availability: candidate.availability,
    retailer: { sourceId: context.dataSourceId, marketplaceSlug: context.marketplaceSlug, name: context.retailerName },
    provenance: { watchPageUrl: watchUrl },
    affiliateAvailable,
  });

  result.judged[verdict.verdict] += 1;

  if (verdict.verdict === "IGNORE") {
    return;
  }

  // Commercial/merchandising priority (task item 8) — computed here so a
  // future caller can sort/surface by it, kept entirely separate from
  // `verdict` (deal truth) and not yet consumed by anything.
  calculateMerchandisingPriority({
    dealScore: verdict.score,
    affiliateAvailable,
    freshnessHours: 0,
    discountPercent: filter.discountPercent,
    savingsAmount: filter.savingsAmount,
  });

  // Both WATCH and STRONG_DEAL are worth tracking (task item 9: retailer
  // RRP alone must never itself produce an active Cheapskit deal — only
  // WATCHING/inspection). Deal TRUTH remains entirely evaluateDeals()'s
  // own decision, downstream of handOffDealWatchCandidates, regardless of
  // verdict.
  result.handedOffListings.push(candidate.listing);
}

export async function processOneWatchTarget(
  context: DealWatchRetailerContext,
  target: WatchTarget,
  judge: DealJudge
): Promise<ProcessWatchTargetResult> {
  const checkResult = await checkDealWatchPage(context, target);

  const result: ProcessWatchTargetResult = {
    checkResult,
    candidatesInspected: 0,
    candidatesFilteredOut: 0,
    periodicRechecks: 0,
    judged: emptyJudgedCounts(),
    handedOffListings: [],
  };

  if (checkResult.status !== "changed" && checkResult.status !== "unchanged") {
    return result;
  }

  const deltaUrls = new Set<string>();

  if (checkResult.status === "changed") {
    // Task item 7A/7B/7C: inspect a URL only when it's new, its deal-page
    // price differs from Cheapskit's own stored listing price, or its
    // card-local discountPercent differs from the last observed value —
    // never every product on a changed page. New URLs take priority, then
    // price-changed, then discount-changed, when the combined set exceeds
    // the per-check bound.
    const boundedUrls = [...checkResult.newUrls, ...checkResult.priceChangedUrls, ...checkResult.discountChangedUrls]
      .filter((url, index, all) => all.indexOf(url) === index)
      .slice(0, MAX_NEW_PRODUCTS_PER_WATCH_CHECK);

    for (const url of boundedUrls) {
      deltaUrls.add(url);
      await inspectFilterJudgeAndCollect(url, context, checkResult.watchUrl, judge, result);
    }
  }

  // Bounded periodic recheck (task item 4) — runs on "changed" AND
  // "unchanged" (see this module's own doc for why), never on "baseline"
  // (a brand-new watch target's own first-ever lineup is not yet due for
  // anything). Eligibility comes ENTIRELY from
  // loadDealHubProductRecheckCandidates's own query (discovered_from =
  // THIS watch page) — never every product on the page, never the old
  // catalogue crawler.
  const recheckCandidates = await loadDealHubProductRecheckCandidates(context.dataSourceId, checkResult.watchUrl);
  const eligibleForRecheck = recheckCandidates.filter((candidate) => !deltaUrls.has(candidate.url));
  const periodicUrls = selectPeriodicRecheckCandidates(eligibleForRecheck, MAX_DEAL_PRODUCT_RECHECKS_PER_TICK);

  for (const candidate of periodicUrls) {
    result.periodicRechecks += 1;
    await inspectFilterJudgeAndCollect(candidate.url, context, checkResult.watchUrl, judge, result);
  }

  return result;
}
