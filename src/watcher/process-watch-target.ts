/**
 * processOneWatchTarget — the per-TARGET (one watch page) unit of work:
 *
 *   checkDealWatchPage() -> (only when genuinely "changed") inspect each
 *   new/changed product link -> passesCheapDealFilter() -> DealJudge.evaluate()
 *   -> collect qualifying listings -> handOffDealWatchCandidates()
 *
 * Extracted out of run-deal-watch-check.ts (the per-SOURCE orchestrator,
 * which loops this over every watch page for one retailer) so the
 * scheduler's own cross-source, due-order pass
 * (src/operations/scheduler/run-due-deal-watch-pages.ts) can drive
 * individual due targets directly, in due order, across DIFFERENT
 * retailers within one shared per-tick budget — see that module's own doc
 * for why per-source looping alone would not respect a global due-order.
 *
 * `"baseline"`, `"unchanged"`, and `"not_watchable"` checkDealWatchPage()
 * results all do NO further work here (task item 5: a baseline must never
 * look like a wave of new deals; item 3: unchanged must never inspect
 * products; a not-watchable page is never inspected at all) — only
 * `"changed"` proceeds past this point, and even then only for the
 * `newUrls`/`priceChangedUrls` it reports (task item 7), never a full
 * re-scan of every product on the page.
 */

import "server-only";

import { calculateMerchandisingPriority } from "@/deals/merchandising-priority";
import type { NormalizedListing } from "@/ingestion/types";

import { checkDealWatchPage } from "./check-deal-watch-page";
import { MAX_NEW_PRODUCTS_PER_WATCH_CHECK } from "./config";
import { passesCheapDealFilter } from "./deal-filter";
import { inspectCandidateProductPage } from "./inspect-candidate";
import type { DealJudge, DealJudgeVerdictLabel, DealWatchRetailerContext, WatchPageCheckResult, WatchTarget } from "./types";

export interface ProcessWatchTargetResult {
  checkResult: WatchPageCheckResult;
  candidatesInspected: number;
  candidatesFilteredOut: number;
  judged: Record<DealJudgeVerdictLabel, number>;
  handedOffListings: NormalizedListing[];
}

function emptyJudgedCounts(): Record<DealJudgeVerdictLabel, number> {
  return { IGNORE: 0, WATCH: 0, STRONG_DEAL: 0 };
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
    judged: emptyJudgedCounts(),
    handedOffListings: [],
  };

  if (checkResult.status !== "changed") {
    return result;
  }

  // Task item 7: inspect a URL only when it's new (7A) or its deal-page
  // price differs from Cheapskit's own stored listing price (7B) — never
  // every product on a changed page. New URLs take priority over
  // price-changed ones when the combined set exceeds the per-check bound.
  const boundedUrls = [...checkResult.newUrls, ...checkResult.priceChangedUrls].slice(0, MAX_NEW_PRODUCTS_PER_WATCH_CHECK);

  for (const url of boundedUrls) {
    const candidate = await inspectCandidateProductPage(url, context, checkResult.watchUrl);

    if (!candidate) {
      continue;
    }

    result.candidatesInspected += 1;

    const filter = passesCheapDealFilter({ currentPrice: candidate.currentPrice, referencePrice: candidate.referencePrice });

    if (!filter.passes) {
      result.candidatesFilteredOut += 1;
      continue;
    }

    if (!candidate.listing) {
      // A trustworthy discount SIGNAL but no valid, price-observable
      // NormalizedListing to actually ingest — nothing safe to hand off.
      continue;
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
      provenance: { watchPageUrl: checkResult.watchUrl },
      affiliateAvailable,
    });

    result.judged[verdict.verdict] += 1;

    if (verdict.verdict === "IGNORE") {
      continue;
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
    // own decision, downstream of handOffDealWatchCandidates, regardless
    // of verdict.
    result.handedOffListings.push(candidate.listing);
  }

  return result;
}
