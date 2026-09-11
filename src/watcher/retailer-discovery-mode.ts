/**
 * Generic Website Retailer discovery mode (task Part A, section 1) — a
 * pure, DERIVED classification of how a retailer is currently being
 * monitored, built entirely from counts the existing `discovered_pages`
 * table already supports (PAGE_TYPES / DISCOVERY_STATUSES,
 * src/ingestion/adapters/web-crawl/discovery/types.ts) — no new schema, no
 * migration, no hostname/brand special-casing of any kind.
 *
 * -----------------------------------------------------------------------------
 * Production bug fix: Harvey Norman showed "Mode: Unsupported" alongside
 * "No deal hubs found, but catalog discovery is available"
 * -----------------------------------------------------------------------------
 * That reason text was written for a retailer that had at least SOME
 * discovery activity, but it never checked whether any ACTUAL catalog (or
 * product) candidate evidence existed to back the claim "catalog discovery
 * is available" — a retailer with 0 sale pages, 0 category pages, and 0
 * product pages (Harvey Norman's exact production numbers) got the same
 * reason as one that genuinely had unvalidated category candidates sitting
 * around. Fixed by distinguishing three genuinely different facts (task's
 * own A/B/C):
 *
 *   A. a discovery STRATEGY is supported by Cheapskit (always true —
 *      Tier 1-4 all exist in code) — never itself a reason to claim
 *      anything about ONE retailer.
 *   B. this retailer actually produced RAW candidates (any confidence,
 *      `discovery_status='discovered'`) for a tier, even if never
 *      validated yet.
 *   C. this retailer has VALIDATED (page_type_confidence=1 — see
 *      due-watch-targets.ts's own doc) targets for a tier.
 *
 * A brand-new CATALOG_CANDIDATE/PRODUCT_CANDIDATE mode reports (B) honestly
 * ("candidates found but not yet validated") instead of silently folding it
 * into UNSUPPORTED or (worse) implying a Tier that hasn't actually produced
 * anything usable. UNSUPPORTED's own reason text now ONLY claims "catalog
 * discovery is available" when raw catalog/product candidates actually
 * exist — Harvey Norman's real 0/0/0 numbers now correctly produce the
 * "nothing found" reason instead.
 *
 * The mode is a STRICT function of factual discovery/validation results:
 *
 *   >=1 VALIDATED 'sale' target       -> DEAL_HUB
 *   >=1 VALIDATED 'category' target   -> CATALOG_FALLBACK
 *   >=1 VALIDATED 'product' target    -> PRODUCT_FALLBACK
 *   a manual watch URL exists         -> MANUAL
 *   >=1 RAW (unvalidated) category candidate -> CATALOG_CANDIDATE
 *   >=1 RAW (unvalidated) product candidate  -> PRODUCT_CANDIDATE
 *   none of the above                 -> UNSUPPORTED, with a concrete reason
 *
 * "Validated" means `page_type_confidence = 1` — the exact pre-existing
 * marker `upsertManualWatchUrl`/`upsertVerifiedWatchTargets`
 * (discovery/repository.ts) already write for an admin-registered or AI
 * Retailer Scout + `assessDealWatchTarget`-confirmed page; raw discovery
 * classification (classify.ts) never writes this value on its own. A page
 * that failed real content validation is flipped to `page_type = 'other'`
 * by `markDiscoveredPageNotWatchable` and naturally stops counting in
 * EITHER the validated or the raw-candidate count — this module never
 * re-validates content itself, it only reads what the existing pipeline
 * already concluded.
 */

export const RETAILER_DISCOVERY_MODES = [
  "DEAL_HUB",
  "CATALOG_FALLBACK",
  "PRODUCT_FALLBACK",
  "CATALOG_CANDIDATE",
  "PRODUCT_CANDIDATE",
  "MANUAL",
  "UNSUPPORTED",
] as const;
export type RetailerDiscoveryMode = (typeof RETAILER_DISCOVERY_MODES)[number];

export interface RetailerDiscoveryModeInput {
  /** discovered_pages: page_type='sale' AND discovery_status='discovered' AND page_type_confidence=1 (VALIDATED — see this file's own doc). */
  watchableSaleCount: number;
  /** discovered_pages: page_type='category' AND discovery_status='discovered' AND page_type_confidence=1 (VALIDATED). */
  watchableCategoryCount: number;
  /** discovered_pages: page_type='product' AND discovery_status='discovered' AND page_type_confidence=1 (VALIDATED). */
  watchableProductCount: number;
  /**
   * discovered_pages: page_type='category' AND discovery_status='discovered'
   * — ANY confidence, including raw/never-validated candidates. Always
   * `>= watchableCategoryCount` (validated is a subset of raw). Used ONLY
   * to distinguish CATALOG_CANDIDATE from a genuine "nothing found"
   * UNSUPPORTED — never counted as a real watch target anywhere else.
   */
  rawCategoryCandidateCount: number;
  /** Same as rawCategoryCandidateCount, for page_type='product'. */
  rawProductCandidateCount: number;
  /** discovered_pages: discovery_method='manual' (src/watcher/register-watch-url.ts's "Add Watch URL" admin action) AND discovery_status='discovered'. */
  hasManualWatchUrl: boolean;
  /** True when discovery's OWN robots.txt fetch was unreachable (discoverRetailerSite's run-level-failure path, src/ingestion/adapters/web-crawl/discovery/discover.ts) — the one case where discovery genuinely never got to classify a single page. */
  blockedByRobots: boolean;
}

export interface RetailerDiscoveryModeResult {
  mode: RetailerDiscoveryMode;
  /** Set for UNSUPPORTED and the two *_CANDIDATE modes — a concrete, honest reason (task's own examples), never a silent no-op. Null only for a mode that needs no further explanation (DEAL_HUB/CATALOG_FALLBACK/PRODUCT_FALLBACK/MANUAL). */
  reason: string | null;
}

export const UNSUPPORTED_REASON_ROBOTS_BLOCKED = "robots.txt prevents supported discovery";
export const UNSUPPORTED_REASON_NOTHING_FOUND = "No usable sitemap, category, or product pages found";
export const CATALOG_CANDIDATE_REASON = "Catalog candidates found but not yet validated as watchable";
export const PRODUCT_CANDIDATE_REASON = "Product sitemap candidates found but not yet validated as watchable";

export function deriveRetailerDiscoveryMode(input: RetailerDiscoveryModeInput): RetailerDiscoveryModeResult {
  if (input.watchableSaleCount > 0) {
    return { mode: "DEAL_HUB", reason: null };
  }

  if (input.watchableCategoryCount > 0) {
    return { mode: "CATALOG_FALLBACK", reason: null };
  }

  if (input.watchableProductCount > 0) {
    return { mode: "PRODUCT_FALLBACK", reason: null };
  }

  if (input.hasManualWatchUrl) {
    return { mode: "MANUAL", reason: null };
  }

  if (input.rawCategoryCandidateCount > 0) {
    return { mode: "CATALOG_CANDIDATE", reason: CATALOG_CANDIDATE_REASON };
  }

  if (input.rawProductCandidateCount > 0) {
    return { mode: "PRODUCT_CANDIDATE", reason: PRODUCT_CANDIDATE_REASON };
  }

  if (input.blockedByRobots) {
    return { mode: "UNSUPPORTED", reason: UNSUPPORTED_REASON_ROBOTS_BLOCKED };
  }

  return { mode: "UNSUPPORTED", reason: UNSUPPORTED_REASON_NOTHING_FOUND };
}
