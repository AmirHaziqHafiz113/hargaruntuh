/**
 * The ONE real `MalaysiaRetailAcquisitionProvider` implementation — bounded,
 * on-demand, read-only lookup across Cheapskit's EXISTING active Malaysian
 * retailer sources (`data_sources` rows an admin has already onboarded via
 * Retailer Scout) for ONE identified Shopee product.
 *
 * Explicitly NOT the old catalogue crawler (src/operations/retailers/,
 * src/watcher/ — both untouched): this never runs a scheduled scan, never
 * writes to `discovered_pages`/`listings`/watcher state, and never crawls a
 * whole site. It is a single, bounded read for one product, torn down when
 * the request completes.
 *
 * Priority per retailer, in order (task section 4):
 *   1. Already-known discovered product URLs (`discovered_pages`,
 *      page_type='product') — cheapest, and doubles as this run's own
 *      "already discovered by the watcher" cache layer.
 *   2. Sitemap-based discovery (robots.txt -> declared/guessed sitemap.xml
 *      -> walkSitemaps), filtered to URLs whose own path plausibly mentions
 *      the queried product BEFORE any candidate page is ever fetched.
 *
 * Deliberately NOT implemented: a guessed on-site "search endpoint" URL
 * (task section 4's option 2). No `searchUrlTemplate`/query-string
 * convention exists anywhere in `data_sources.configuration`
 * (WebCrawlSourceConfigurationV1 only carries rootUrl/hostname — see
 * src/operations/retailers/types.ts, untouched here since Retailer Scout
 * onboarding is explicitly off-limits this phase), and guessing common CMS
 * search patterns (`/?s=`, `/search?q=`) across arbitrary, unverified
 * retailer domains is unreliable enough to be dishonest to ship as a real
 * capability — see the final report's own "not built" note. Bounded
 * same-domain link-following (option 4) is likewise skipped for the same
 * reason: sitemap discovery already covers the reliable, verifiable case.
 *
 * Bounds (task section 5) — enforced here, independent of any per-request
 * fetch budget the underlying primitives also apply:
 *   - MAX_RETAILERS_CHECKED active sources considered at all.
 *   - MAX_CANDIDATE_PAGES_PER_RETAILER candidate pages fetched per retailer.
 *   - MAX_TOTAL_CANDIDATE_PAGES candidate pages fetched across the whole run.
 *   - Stops early once STOP_AFTER_RETAILER_COUNT distinct retailers have
 *     each contributed at least one raw candidate.
 */

import "server-only";

import { supabaseAdmin } from "@/lib/supabase-admin";
import { getDiscoveredPages } from "@/ingestion/adapters/web-crawl/discovery/repository";
import type { FetchBudget } from "@/ingestion/adapters/web-crawl/discovery/fetch";
import { fetchRobots } from "@/ingestion/adapters/web-crawl/discovery/robots";
import type { DiscoveryLimits } from "@/ingestion/adapters/web-crawl/discovery/config";
import { DEFAULT_DISCOVERY_LIMITS } from "@/ingestion/adapters/web-crawl/discovery/config";
import { walkSitemaps } from "@/ingestion/adapters/web-crawl/discovery/sitemap";
import { parseWebCrawlConfiguration, WEB_CRAWL_SOURCE_TYPE } from "@/operations/retailers/types";

import { fetchAndExtractRetailProduct } from "./retail-fetch";
import type { MalaysiaRetailAcquisitionProvider, RetailAcquisitionQuery, RetailAcquisitionResult, RetailCandidate } from "./retail-types";

export const MAX_RETAILERS_CHECKED = 8;
export const MAX_CANDIDATE_PAGES_PER_RETAILER = 3;
export const MAX_TOTAL_CANDIDATE_PAGES = 15;
export const STOP_AFTER_RETAILER_COUNT = 3;

const ACQUISITION_LIMITS: DiscoveryLimits = {
  ...DEFAULT_DISCOVERY_LIMITS,
  maxSitemapFiles: 5,
  maxSitemapIndexDepth: 2,
  requestTimeoutMs: 8_000,
};

/** Total outbound HTTP requests (robots + sitemaps + candidate pages) this run allows across EVERY retailer combined — the umbrella cap, independent of the per-retailer/per-run page counts above. */
const ACQUISITION_REQUEST_BUDGET = 60;

export interface RetailerSourceRow {
  dataSourceId: string;
  merchantName: string;
  rootUrl: string;
  hostname: string;
}

export interface KnownProductPage {
  url: string;
}

/**
 * Exported so retail-benchmark-provider.ts can reuse the SAME "which
 * retailers has an admin already onboarded" read for its own search-discovery-result
 * credibility classification (a domain Cheapskit already vetted via
 * Retailer Scout is AUTHORIZED_RETAILER, never merely ESTABLISHED_RETAILER)
 * — never a second, independently-written copy of this query.
 */
export async function listActiveRetailerSources(): Promise<RetailerSourceRow[]> {
  try {
    const { data, error } = await supabaseAdmin
      .from("data_sources")
      .select("id, configuration, marketplace:marketplaces!inner ( name )")
      .eq("source_type", WEB_CRAWL_SOURCE_TYPE)
      .eq("is_active", true)
      .limit(MAX_RETAILERS_CHECKED);

    if (error) {
      throw error;
    }

    const rows = (data ?? []) as unknown as Array<{ id: string; configuration: unknown; marketplace: { name: string } | null }>;
    const sources: RetailerSourceRow[] = [];

    for (const row of rows) {
      const config = parseWebCrawlConfiguration(row.configuration);

      if (!config) {
        continue;
      }

      sources.push({ dataSourceId: row.id, merchantName: row.marketplace?.name ?? config.hostname, rootUrl: config.rootUrl, hostname: config.hostname });
    }

    return sources;
  } catch (error) {
    console.error("[shopee-retail-acquisition] active retailer source lookup failed:", error);

    return [];
  }
}

async function listKnownProductPages(dataSourceId: string): Promise<KnownProductPage[]> {
  const result = await getDiscoveredPages({ dataSourceId, page: 1, pageSize: 50, pageType: "product" });

  if (result.status !== "ok") {
    return [];
  }

  return result.pages.map((page) => ({ url: page.url }));
}

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length >= 3);
}

function isRelevantUrl(url: string, tokens: string[]): boolean {
  if (tokens.length === 0) {
    return false;
  }

  let pathname: string;

  try {
    pathname = new URL(url).pathname.toLowerCase();
  } catch {
    return false;
  }

  const normalized = pathname.replace(/[^a-z0-9]+/g, " ");

  return tokens.some((token) => normalized.includes(token));
}

export interface OnDemandRetailAcquisitionDependencies {
  listActiveRetailerSources?: () => Promise<RetailerSourceRow[]>;
  listKnownProductPages?: (dataSourceId: string) => Promise<KnownProductPage[]>;
  fetchRobotsFn?: typeof fetchRobots;
  walkSitemapsFn?: typeof walkSitemaps;
  fetchProductFn?: typeof fetchAndExtractRetailProduct;
}

async function discoverSitemapCandidateUrls(
  source: RetailerSourceRow,
  tokens: string[],
  budget: FetchBudget,
  deps: Required<Pick<OnDemandRetailAcquisitionDependencies, "fetchRobotsFn" | "walkSitemapsFn">>
): Promise<string[]> {
  let origin: string;

  try {
    origin = new URL(source.rootUrl).origin;
  } catch {
    return [];
  }

  const robots = await deps.fetchRobotsFn(origin, source.hostname, budget, ACQUISITION_LIMITS);

  if (robots.status === "unreachable") {
    return [];
  }

  const seedSitemapUrls = robots.sitemaps.length > 0 ? robots.sitemaps : [`${origin}/sitemap.xml`];
  const isAllowed = robots.status === "parsed" ? robots.isAllowed : () => true;

  const walked = await deps.walkSitemapsFn({ seedSitemapUrls, hostname: source.hostname, isAllowed, budget, limits: ACQUISITION_LIMITS });

  return walked.leafHrefs.map((leaf) => leaf.href).filter((href) => isRelevantUrl(href, tokens));
}

/**
 * Creates the on-demand acquisition provider. Every real dependency
 * (DB reads, robots/sitemap fetch, page fetch+extract) is injectable so
 * this stays fully unit-testable with no live network/DB access — the same
 * convention every other provider in this codebase already follows.
 */
export function createOnDemandRetailAcquisitionProvider(deps: OnDemandRetailAcquisitionDependencies = {}): MalaysiaRetailAcquisitionProvider {
  const listSources = deps.listActiveRetailerSources ?? listActiveRetailerSources;
  const listKnown = deps.listKnownProductPages ?? listKnownProductPages;
  const fetchRobotsFn = deps.fetchRobotsFn ?? fetchRobots;
  const walkSitemapsFn = deps.walkSitemapsFn ?? walkSitemaps;
  const fetchProductFn = deps.fetchProductFn ?? fetchAndExtractRetailProduct;

  return {
    providerName: "on-demand-retail-acquisition",

    async acquireCandidates(query: RetailAcquisitionQuery): Promise<RetailAcquisitionResult> {
      const tokens = tokenize(`${query.brand ?? ""} ${query.model ?? ""} ${query.searchName}`);

      if (tokens.length === 0) {
        return { candidates: [] };
      }

      const sources = (await listSources()).slice(0, MAX_RETAILERS_CHECKED);
      const budget: FetchBudget = { remaining: ACQUISITION_REQUEST_BUDGET };

      const candidates: RetailCandidate[] = [];
      const contributingRetailers = new Set<string>();
      let totalPagesFetched = 0;

      for (const source of sources) {
        if (totalPagesFetched >= MAX_TOTAL_CANDIDATE_PAGES || contributingRetailers.size >= STOP_AFTER_RETAILER_COUNT) {
          break;
        }

        let candidateUrls: string[] = [];

        try {
          const known = await listKnown(source.dataSourceId);
          candidateUrls = known.map((page) => page.url).filter((url) => isRelevantUrl(url, tokens));
        } catch (error) {
          console.error("[shopee-retail-acquisition] known-page lookup failed:", error);
        }

        if (candidateUrls.length === 0 && budget.remaining > 0) {
          try {
            candidateUrls = await discoverSitemapCandidateUrls(source, tokens, budget, { fetchRobotsFn, walkSitemapsFn });
          } catch (error) {
            console.error("[shopee-retail-acquisition] sitemap discovery failed:", error);
          }
        }

        const uniqueUrls = [...new Set(candidateUrls)].slice(0, MAX_CANDIDATE_PAGES_PER_RETAILER);
        let contributedFromThisRetailer = false;

        for (const url of uniqueUrls) {
          if (totalPagesFetched >= MAX_TOTAL_CANDIDATE_PAGES || budget.remaining <= 0) {
            break;
          }

          totalPagesFetched += 1;

          const fetched = await fetchProductFn({
            url,
            hostname: source.hostname,
            merchantName: source.merchantName,
            budget,
            timeoutMs: ACQUISITION_LIMITS.requestTimeoutMs,
            maxRedirects: ACQUISITION_LIMITS.maxRedirects,
            maxResponseBytes: ACQUISITION_LIMITS.maxResponseBytes,
          });

          if (fetched.ok) {
            candidates.push(fetched.candidate);
            contributedFromThisRetailer = true;
          }
        }

        if (contributedFromThisRetailer) {
          contributingRetailers.add(source.dataSourceId);
        }
      }

      return { candidates };
    },
  };
}
