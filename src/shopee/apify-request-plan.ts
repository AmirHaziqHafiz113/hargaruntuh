/**
 * The request plan for one Apify Shopee source run (pure constants; no imports
 * of anything heavy, so the adapter can use it without pulling in Supabase).
 *
 * Two kinds of unit appear here and they must not be confused:
 *
 *  - On a METERED invocation (Cloudflare Workers Free, see
 *    src/lib/observability/request-meter.ts) every number below is a MANDATORY
 *    RESERVE the meter protects: optional work (identity AI, market evidence, a
 *    DeepSeek retry) is only allowed while `count + cost + reserve <= limit`.
 *    The real count comes from the fetch boundary, never from this arithmetic.
 *  - On an UNMETERED invocation (scheduled cron, local dev) there is no meter, so
 *    apify-verification.ts falls back to a static split of the 45-request
 *    ScheduledInvocationBudget built from the same constants.
 *
 * Every figure counts EXTERNAL requests (one Supabase REST call, one Apify /
 * Tavily / DeepSeek / retailer fetch hop each), derived from the code path.
 */

/**
 * Static-path only (unmetered): requests already spent by the time the
 * afterIngestion hook runs for a one-product run. run-source (load source,
 * in-flight check) 2 + runIngestion (data source, run row, marketplaces,
 * categories) 4 + budget guard (read, reserve, finalize) 3 + Apify 1 + per-item
 * work 8 + run finish 2 = 20, plus slack for identity checks = 24.
 */
export const APIFY_RUN_BASE_RESERVED_COST = 24;

/** Reads before the market comparison: marketplace ids 1 + deal snapshot (listing + deal) 2. */
export const APIFY_VERIFICATION_PRE_MARKET_COST = 3;

/**
 * The mandatory tail after the market comparison, reserved BEFORE optional
 * evidence is gathered: existing-deal lookup 1 + DeepSeek judge (the request +
 * its usage-ledger insert; a retry is optional and meter-gated) 2 + deal upsert
 * (read existing reason + write) 2 + import-run outcome (metadata read + write)
 * 2 + retailer-usage buffer flush slack 1 = 8. A failure event (+2) only happens
 * on a path where the judge and deal write (4) were never spent, so it fits the
 * same reserve. Automatic social queueing adds more ONLY if
 * AUTOMATIC_SOCIAL_GENERATION_ENABLED is on — keep it off.
 */
export const APIFY_VERIFICATION_TAIL_RESERVED_COST = 8;

/** Everything one verification needs outside optional market evidence. */
export const APIFY_VERIFICATION_FIXED_COST = APIFY_VERIFICATION_PRE_MARKET_COST + APIFY_VERIFICATION_TAIL_RESERVED_COST;

/**
 * Mandatory requests for ONE persisted item during ingestion: merchant select +
 * write 2, listing lookup 1, same-product sibling lookup 1, canonical-product
 * candidate query 1, product insert 1, listing insert 1, opening price_history 1 = 8.
 * (Optional identity-AI checks are NOT included — they are gated, not reserved.)
 */
export const APIFY_INGEST_PER_ITEM_MANDATORY_REQUESTS = 8;

/**
 * The part of one item's ingestion that comes AFTER the (optional) identity-AI
 * decision point: product insert 1 + listing insert 1 + opening price_history 1.
 * (merchant 2, listing lookup 1, sibling lookup 1 and the candidate query 1 have
 * already been spent by the time identity AI is considered.)
 */
export const APIFY_INGEST_ITEM_REQUESTS_AFTER_IDENTITY = 3;

/** finishImportRun 1 + markDataSourceSuccess 1. */
export const APIFY_INGEST_RUN_FINISH_REQUESTS = 2;

/**
 * Mandatory requests still to come at the MOMENT an item's identity AI is
 * considered, for a run of `itemCount` items — the reserve the meter must keep
 * intact against that optional call. The current item's remaining work, every
 * LATER item in full, the run finish, and the whole verification. (Using the
 * full per-item 8 here would double-count work that is already in the meter's
 * real count and starve the identity check.)
 */
export function apifyMandatoryRequestsAfterLoad(itemCount: number): number {
  const laterItems = Math.max(0, itemCount - 1);

  return laterItems * APIFY_INGEST_PER_ITEM_MANDATORY_REQUESTS + (itemCount > 0 ? APIFY_INGEST_ITEM_REQUESTS_AFTER_IDENTITY : 0) + APIFY_INGEST_RUN_FINISH_REQUESTS + APIFY_VERIFICATION_FIXED_COST;
}
