/**
 * Shared contracts for retailer site discovery (Promo Discovery Phase 2).
 * Pure types only — no database, no network.
 */

/** Matches `discovered_pages_page_type_check` in supabase/migrations/0020_retailer_discovery.sql. */
export const PAGE_TYPES = ["unknown", "product", "category", "sale", "sitemap", "other"] as const;
export type PageType = (typeof PAGE_TYPES)[number];

/** Matches `discovered_pages_discovery_status_check`. */
export const DISCOVERY_STATUSES = ["discovered", "blocked", "error"] as const;
export type DiscoveryStatus = (typeof DISCOVERY_STATUSES)[number];

/** Matches `discovered_pages_discovery_method_check`. `manual` is never produced by the discovery crawl itself — only by src/watcher/register-watch-url.ts's "Add Watch URL" admin action. */
export const DISCOVERY_METHODS = ["root", "sitemap", "link", "manual"] as const;
export type DiscoveryMethod = (typeof DISCOVERY_METHODS)[number];

/** Pure URL-evidence classification result — see classify.ts. Never a claim about the page's actual content, since Phase 2 never fetches/parses a candidate page beyond the small set used for HTML link discovery itself. */
export interface PageClassification {
  pageType: PageType;
  /** 0 (no evidence) to 1 (structural certainty, e.g. a `.xml` sitemap reference) — deliberately capped well below 1 for every content-page guess; see classify.ts's own doc. */
  confidence: number;
  reason: string;
}

/** One candidate URL discovery has resolved enough to persist — the input shape to the repository's upsert. */
export interface DiscoveredPageCandidate {
  /** As found in the source (sitemap `<loc>` text, `href` attribute, or the root URL itself) — pre-normalization. */
  rawUrl: string;
  normalizedUrl: string;
  hostname: string;
  classification: PageClassification;
  discoveryMethod: DiscoveryMethod;
  /** Normalized URL of the sitemap/page this was found via, or null for a run's own entry points (root, guessed/declared sitemap). */
  discoveredFrom: string | null;
  /** True/false when robots.txt rules were evaluated for this URL, null when unknown (robots unreachable, or never checked). */
  robotsAllowed: boolean | null;
  discoveryStatus: DiscoveryStatus;
}

/** A safe, small, non-fatal issue surfaced from one stage of a discovery run — never a full HTML/XML body, never a stack trace. */
export interface DiscoveryIssue {
  stage: "robots" | "sitemap" | "html" | "persist";
  url: string | null;
  message: string;
}

export interface DiscoverRetailerSiteResult {
  /** Distinct in-scope candidate URLs this run processed (post scope/robots/asset filtering), before the maxUrlsDiscovered cap. */
  pagesDiscovered: number;
  pagesInserted: number;
  pagesUpdated: number;
  /** Candidate URLs excluded from further use because robots.txt disallows them — still recorded (discovery_status = 'blocked'), never fetched. */
  blockedByRobots: number;
  productCandidates: number;
  categoryCandidates: number;
  saleCandidates: number;
  /**
   * Retailer root-PATH scope accounting (see url.ts's isWithinSourceRootPath)
   * — every href resolveCandidate evaluated across sitemap leaves AND HTML
   * fallback links, and how many were kept vs. rejected specifically for
   * living outside the configured root path (e.g. a `/fr/` URL when the
   * source root is `https://www.asus.com/my/`). Distinct from
   * `blockedByRobots` (a robots.txt decision) and from ordinary
   * malformed/cross-host rejections, which are not counted here.
   */
  rootScopeUrlsSeen: number;
  rootScopeUrlsAccepted: number;
  rootScopeUrlsRejected: number;
  /**
   * Outbound HTTP requests this run actually issued (robots.txt + every
   * sitemap file + every HTML fallback page) — `limits.maxRequestsPerRun`
   * minus whatever remained of that budget when the run finished. Lets a
   * caller sharing a larger budget across several stages (see
   * src/operations/retailers/scan-budget.ts) book the real cost back
   * against its own accounting instead of assuming the full ceiling was
   * spent.
   */
  requestsUsed: number;
  /**
   * True when this run stopped because its OWN request budget
   * (`limits.maxRequestsPerRun`) was exhausted, not merely because there
   * was nothing left to discover — i.e. lower-priority sitemap/HTML-
   * followup exploration was skipped and could find more on a future run.
   * Never true for a run that finished naturally with budget to spare.
   */
  discoveryDeferred: boolean;
  errors: DiscoveryIssue[];
}
