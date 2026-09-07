/**
 * `BraveRetailUrlDiscoveryProvider` — the one real `RetailUrlDiscoveryProvider`
 * implementation, backed by Brave's Web Search API (client.ts).
 *
 * -----------------------------------------------------------------------------
 * Why a search result can never become price evidence (task section 7)
 * -----------------------------------------------------------------------------
 * A Brave result's `title`/`description` is exactly what it sounds like — a
 * search snippet, which can be stale, cached, wrong, or even mention a
 * DIFFERENT seller's price than the page itself now shows. This provider
 * therefore returns ONLY `{title, url, domain, discoveredAt}` —
 * deliberately no price field exists anywhere in `DiscoveredUrlCandidate`
 * for a caller to be tempted to read. Turning a discovered URL into actual
 * evidence is entirely retail-benchmark-provider.ts's job downstream: fetch
 * the URL for real (retail-fetch.ts's `fetchAndExtractRetailProduct`,
 * exactly the same primitive the sitemap-based acquisition path already
 * uses), verify product identity (retail-matching.ts, unchanged), and only
 * then accept a price.
 *
 * Bounds (task section 9): at most MAX_BRAVE_SEARCHES queries, each
 * requesting at most MAX_BRAVE_RESULTS_PER_SEARCH results; combined results
 * are hard-filtered (domain-filter.ts), ranked, deduped by URL and by
 * domain (one candidate per domain — this provider is sourcing INDEPENDENT
 * retailers, not multiple pages from the same one), and capped to
 * MAX_BRAVE_CANDIDATE_PAGE_FETCHES before being returned — the caller never
 * needs its own separate cap on how many of these to fetch.
 */

import "server-only";

import { searchBraveWeb } from "./client";
import { domainOf, isExcludedResult, rankResultRelevance } from "./domain-filter";
import type { BraveSearchEnv } from "./config";
import type { DiscoveredUrlCandidate, RetailUrlDiscoveryProvider, RetailUrlDiscoveryQuery, RetailUrlDiscoveryResult } from "../retail-url-discovery-types";

export const MAX_BRAVE_SEARCHES = 2;
export const MAX_BRAVE_RESULTS_PER_SEARCH = 10;
export const MAX_BRAVE_CANDIDATE_PAGE_FETCHES = 10;

const BRAVE_SEARCH_TIMEOUT_MS = 6_000;
const BRAVE_SEARCH_COUNTRY = "MY";
const BRAVE_SEARCH_LANG = "en";

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length >= 3);
}

/**
 * Builds at most MAX_BRAVE_SEARCHES queries from already-known, deterministic
 * product identity — never DeepSeek-generated (task: "Do not ask DeepSeek to
 * generate arbitrary search queries unless product identity is genuinely
 * ambiguous" — identity is already required to be HIGH/MEDIUM confidence
 * before this provider is ever reached at all, so it is never ambiguous
 * here). A strong model number gets its own targeted query instead of a
 * second generic one.
 */
export function buildBraveSearchQueries(query: RetailUrlDiscoveryQuery): string[] {
  const productName = `${query.brand ?? ""} ${query.model ?? ""}`.trim() || query.searchName.trim();

  if (productName.length === 0) {
    return [];
  }

  const queries = [`"${productName}" Malaysia price`];

  if (query.modelNumber && query.modelNumber.trim().length > 0) {
    queries.push(`"${query.modelNumber.trim()}" Malaysia`);
  } else {
    queries.push(`"${productName}" Malaysia buy`);
  }

  return queries.slice(0, MAX_BRAVE_SEARCHES);
}

export interface BraveRetailUrlDiscoveryDependencies {
  /** Injectable for tests. Defaults to the real Brave client. */
  search?: typeof searchBraveWeb;
  env?: BraveSearchEnv;
}

export function createBraveRetailUrlDiscoveryProvider(deps: BraveRetailUrlDiscoveryDependencies = {}): RetailUrlDiscoveryProvider {
  const search = deps.search ?? searchBraveWeb;

  return {
    providerName: "brave-retail-url-discovery",

    async discoverCandidateUrls(query: RetailUrlDiscoveryQuery): Promise<RetailUrlDiscoveryResult> {
      const queries = buildBraveSearchQueries(query);

      if (queries.length === 0) {
        return { candidates: [] };
      }

      const tokens = tokenize(`${query.brand ?? ""} ${query.model ?? ""} ${query.searchName}`);
      const discoveredAt = new Date().toISOString();
      const seenUrls = new Set<string>();
      const bestPerDomain = new Map<string, { title: string; url: string; score: number }>();

      for (const q of queries) {
        const result = await search({
          query: q,
          country: BRAVE_SEARCH_COUNTRY,
          searchLang: BRAVE_SEARCH_LANG,
          count: MAX_BRAVE_RESULTS_PER_SEARCH,
          timeoutMs: BRAVE_SEARCH_TIMEOUT_MS,
          env: deps.env,
        });

        // Fails open — a not_configured/timeout/network_error/rate_limited/
        // http_error/invalid_response result simply yields zero results for
        // this query; the loop (and the whole provider) never throws (task:
        // "Broad discovery should fail open").
        if (result.status !== "ok") {
          continue;
        }

        for (const webResult of result.results) {
          if (seenUrls.has(webResult.url)) {
            continue;
          }

          seenUrls.add(webResult.url);

          if (isExcludedResult(webResult.url, webResult.title)) {
            continue;
          }

          const domain = domainOf(webResult.url);

          if (!domain) {
            continue;
          }

          const score = rankResultRelevance(webResult.url, webResult.title, tokens);
          const existing = bestPerDomain.get(domain);

          if (!existing || score > existing.score) {
            bestPerDomain.set(domain, { title: webResult.title, url: webResult.url, score });
          }
        }
      }

      const ranked = [...bestPerDomain.entries()]
        .map(([domain, entry]) => ({ domain, ...entry }))
        .sort((a, b) => b.score - a.score)
        .slice(0, MAX_BRAVE_CANDIDATE_PAGE_FETCHES);

      const candidates: DiscoveredUrlCandidate[] = ranked.map((entry) => ({
        title: entry.title,
        url: entry.url,
        domain: entry.domain,
        discoveredAt,
      }));

      return { candidates };
    },
  };
}
