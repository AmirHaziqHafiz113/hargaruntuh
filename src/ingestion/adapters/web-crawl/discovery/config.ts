/**
 * Crawl budget — the ONE place every limit for a single "Discover Site" run
 * (src/ingestion/adapters/web-crawl/discovery/discover.ts) is defined.
 *
 * Deliberately conservative: this phase is discovery only (no product
 * extraction), triggered manually by an admin clicking a button — there is
 * no reason to fetch more than a small handful of pages to build a useful
 * page inventory. Every limit below is a hard cap the discovery run itself
 * enforces; none of these can be raised by anything the admin submits
 * (there is no "custom limits" input anywhere in this task).
 */

export interface DiscoveryLimits {
  /** Hard ceiling on TOTAL outbound HTTP requests (robots.txt + every sitemap file + every HTML fallback page) in one run. The umbrella budget — every other per-stage limit below still applies underneath it. */
  maxRequestsPerRun: number;
  /** Ceiling on how many sitemap/sitemap-index files are fetched and parsed, across the whole run — the recursion guard for nested sitemap indexes. */
  maxSitemapFiles: number;
  /** Ceiling on how many sitemap-index levels deep this run will follow (a sitemap index pointing at another index, pointing at another index, ...) — independent of maxSitemapFiles, since a pathological/misconfigured site could otherwise nest shallowly but very widely. */
  maxSitemapIndexDepth: number;
  /** Ceiling on total candidate URLs persisted to `discovered_pages` in one run — the backstop against an enormous sitemap. */
  maxUrlsDiscovered: number;
  /** Ceiling on how many HTML pages this run fetches for link extraction (fallback discovery only — see html-links.ts). Includes the root page itself. */
  maxHtmlPages: number;
  /** Ceiling on links extracted from a single HTML page, before scope/robots/asset filtering — bounds parsing cost on a page with an enormous nav/footer link list. */
  maxLinksPerHtmlPage: number;
  /** Redirect hops a single fetch will follow before giving up — see fetch.ts. */
  maxRedirects: number;
  /** Per-request timeout. */
  requestTimeoutMs: number;
  /** Response bodies larger than this are aborted mid-read, never buffered in full — see fetch.ts. */
  maxResponseBytes: number;
  /** How many fetches this run allows in flight at once — a courtesy to the retailer's server, not just our own resource use. */
  concurrency: number;
}

/**
 * MVP defaults. Every value here is deliberately small: a robots.txt fetch,
 * a handful of sitemap files, one root HTML page (plus a couple of its own
 * links), all done sequentially/lightly. Raising any of these is a decision
 * for a later phase once real retailer sites have been observed, not a
 * config an admin can override today.
 */
export const DEFAULT_DISCOVERY_LIMITS: DiscoveryLimits = {
  maxRequestsPerRun: 40,
  maxSitemapFiles: 15,
  maxSitemapIndexDepth: 3,
  maxUrlsDiscovered: 500,
  maxHtmlPages: 3,
  maxLinksPerHtmlPage: 200,
  maxRedirects: 3,
  requestTimeoutMs: 8_000,
  maxResponseBytes: 2 * 1024 * 1024,
  concurrency: 3,
};

/** Below this many sitemap-derived content URLs, HTML fallback discovery (item 6) also runs — sitemaps are always preferred, HTML link-following is only "when necessary" (task's own wording). */
export const HTML_FALLBACK_THRESHOLD = 5;

export const CRAWLER_USER_AGENT = "CheapskitBot/1.0 (+https://cheapskit.com)";
