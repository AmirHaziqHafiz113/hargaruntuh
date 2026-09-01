/**
 * Feeds already-qualified watcher candidates into the EXISTING ingestion
 * engine (task item 9: "reuse NormalizedListing, price_history, deal
 * evaluation, candidate verification. Do NOT build another deal table.").
 * Server-only.
 *
 * Deliberately the SAME runIngestion() every other source (Shopee, the
 * batch web-crawl collector) already goes through — a small, one-shot,
 * synchronous-`load()` adapter, never a parallel persistence path. This is
 * what guarantees, structurally, that nothing in the watcher can ever
 * write to `products`/`listings`/`price_history`/`deals` directly: this
 * module (and every other watcher module) never imports
 * src/ingestion/repository.ts or src/deals/repository.ts at all.
 *
 * Whether any of these listings' price drops actually become a `deals` row
 * — and at what status (`candidate` vs `active`) — is decided entirely by
 * evaluateDeals() -> source-policy.ts -> verify-website-candidate.ts
 * afterward, exactly as it already is for the batch collector, completely
 * untouched by this module. A WATCH or STRONG_DEAL DealJudge verdict only
 * ever decides whether Cheapskit bothers tracking a product AT ALL — never
 * whether its price drop is real or whether a deal activates (task item
 * 9's own "first retailer RRP observation... does not activate website
 * deal" reminder: this handoff cannot bypass that even if it wanted to,
 * since it never touches `deals` itself).
 */

import "server-only";

import { runIngestion } from "@/ingestion";
import type { IngestionAdapter, IngestionResult, NormalizedListing } from "@/ingestion/types";

export interface DealWatchHandoffTarget {
  sourceSlug: string;
}

/**
 * Returns `null` (never calls runIngestion) when `listings` is empty —
 * an empty batch is not "nothing happened", it means every candidate this
 * check produced was IGNORE-verdicted or had no ingestible listing, and no
 * new import_runs row should be created for zero work.
 */
export async function handOffDealWatchCandidates(
  target: DealWatchHandoffTarget,
  listings: NormalizedListing[]
): Promise<IngestionResult | null> {
  if (listings.length === 0) {
    return null;
  }

  const adapter: IngestionAdapter = {
    sourceSlug: target.sourceSlug,
    load: async () => listings,
    normalize: (raw: unknown) => raw as NormalizedListing,
  };

  return runIngestion(adapter);
}
