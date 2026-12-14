/**
 * `TavilyRetailUrlDiscoveryProvider` — the one real `RetailUrlDiscoveryProvider`
 * implementation, backed by the Tavily Search API (client.ts). Replaces the
 * retired Brave-backed provider — same role, same "DISCOVERY ONLY" posture,
 * same provider-agnostic filtering/ranking (../retail-discovery/domain-filter.ts,
 * unchanged) — only the search backend changed.
 *
 * -----------------------------------------------------------------------------
 * Why a search result can never become price evidence (task section 9)
 * -----------------------------------------------------------------------------
 * A Tavily result's `title`/`content` is exactly what it sounds like — a
 * search snippet, which can be stale, cached, wrong, or even mention a
 * DIFFERENT seller's price than the page itself now shows. This provider
 * therefore returns ONLY `{title, url, domain, discoveredAt}` —
 * deliberately no price field exists anywhere in `DiscoveredUrlCandidate`
 * for a caller to be tempted to read. Turning a discovered URL into actual
 * evidence is entirely retail-benchmark-provider.ts's job downstream: fetch
 * the URL for real (retail-fetch.ts's `fetchAndExtractRetailProduct`,
 * exactly the same primitive the sitemap-based acquisition path already
 * uses), verify product identity, classify credibility, and only then
 * accept a price.
 *
 * -----------------------------------------------------------------------------
 * ONE query per call — cost control is the CALLER's decision (task section 5)
 * -----------------------------------------------------------------------------
 * Unlike the retired Brave provider (which always spent up to 2 searches per
 * product internally), this provider runs EXACTLY ONE Tavily search per
 * `discoverCandidateUrls` call, selected by `options.queryIndex` (1 or 2,
 * default 1). Whether a second call is even worth making is decided entirely
 * by retail-benchmark-provider.ts, AFTER it has fetched/verified query #1's
 * candidates and knows the real evidence count — Tavily's free-tier credits
 * are metered, so a query that turned out to be unnecessary must never be
 * spent just because "we always do 2".
 */

import "server-only";

import { domainOf, isExcludedResult, rankResultRelevance } from "../retail-discovery/domain-filter";
import { normalizeModelCode } from "../../product-identity";
import { extractSizeTokens } from "../size-tokens";
import { searchTavilyWeb } from "./client";
import type { TavilySearchEnv } from "./config";
import type { DiscoveredUrlCandidate, RetailUrlDiscoveryOptions, RetailUrlDiscoveryProvider, RetailUrlDiscoveryQuery, RetailUrlDiscoveryResult } from "../retail-url-discovery-types";

export const MAX_TAVILY_SEARCHES = 2;
export const MAX_TAVILY_RESULTS_PER_SEARCH = 10;
export const MAX_TAVILY_CANDIDATE_PAGE_FETCHES = 10;

const TAVILY_SEARCH_TIMEOUT_MS = 6_000;
/** Tavily's own optional country-boost parameter (task section 7) — a soft signal only; the deterministic query TEXT below always includes "Malaysia" too, independent of this. */
const TAVILY_COUNTRY = "malaysia";

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length >= 3);
}

/**
 * Marketing/origin-claim words that are common right after a brand name in
 * Malaysian marketplace titles ("DESSINI ITALY...", "XYZ KOREA...") but add
 * no search value — a real retailer's own product-page title essentially
 * never repeats a marketplace listing's full SEO tail, so including this
 * kind of noise in the query text makes it LESS likely to match, not more
 * (production bug fix, task Part B section 11: "do not send the giant
 * Shopee SEO title to Tavily — use a deterministic compact identity").
 * Deliberately scoped to QUERY CONSTRUCTION only, in this file — never
 * touches product-identity.ts's own `model`/`confidence` extraction, which
 * other callers (identity matching, admin diagnostics) still depend on
 * unchanged.
 */
const QUERY_NOISE_WORDS = new Set([
  "italy",
  "korea",
  "japan",
  "germany",
  "china",
  "usa",
  "original",
  "originals",
  "genuine",
  "authentic",
  "ready",
  "stock",
  "readystock",
]);

/** Kept small and conservative — a shorter, more distinctive phrase searches better than a longer, noisier one; see this module's own top-of-file compaction doc. */
const MAX_COMPACT_QUERY_MODEL_TOKENS = 4;

/**
 * Builds a short, deterministic product phrase for the Tavily query text —
 * `${brand} ${significant model tokens}`, filtered of common marketing/
 * origin noise and capped to MAX_COMPACT_QUERY_MODEL_TOKENS words. Never the
 * raw, full Shopee SEO title. Falls back to `query.searchName` when brand/
 * model are both absent (matches buildTavilySearchQueries' own prior
 * fallback). Exported so retail-benchmark-provider.ts's discovery
 * diagnostics can log the EXACT compact identity a query was built from
 * (task section 10: "query=<safe compact product identity>").
 */
export function buildCompactProductPhrase(query: RetailUrlDiscoveryQuery): string {
  const brand = (query.brand ?? "").trim();
  const modelTokens = (query.model ?? "")
    .split(/\s+/)
    .filter(Boolean)
    .filter((token) => !QUERY_NOISE_WORDS.has(token.toLowerCase()))
    .slice(0, MAX_COMPACT_QUERY_MODEL_TOKENS);

  const compact = [brand, ...modelTokens].filter((part) => part.length > 0).join(" ").trim();

  return compact.length > 0 ? compact : query.searchName.trim();
}

/**
 * Builds at most MAX_TAVILY_SEARCHES deterministic queries from already-known
 * product identity — never DeepSeek-generated (task: "Do not use DeepSeek to
 * generate search queries" / "Do not generate lots of variants"). A strong
 * model number is PREFERRED as the search term for BOTH queries when present
 * (task section 6: "For strong model number: prefer exact model number" —
 * e.g. `"WH-1000XM5" Malaysia price`), falling back to the compact product
 * phrase otherwise (task section 11 — never the raw, full Shopee title). The
 * literal word "Malaysia" always stays in the query text itself (task
 * section 7), independent of Tavily's own optional country parameter.
 * MAX_TAVILY_SEARCHES itself is unchanged — still at most 2 searches total.
 */
export function buildTavilySearchQueries(query: RetailUrlDiscoveryQuery): string[] {
  const productName = buildCompactProductPhrase(query);

  if (productName.length === 0) {
    return [];
  }

  const code = query.modelNumber?.trim() ?? "";

  if (code === "") {
    // No explicit model code: the existing generic behaviour, unchanged.
    return [`"${productName}" Malaysia price`, `"${productName}" Malaysia buy`].slice(0, MAX_TAVILY_SEARCHES);
  }

  // Strong identity: the exact code leads BOTH queries and the brand rides along (retailers index by brand + code), then
  // query 1 adds the capacity/size spec found in the title ("2.0HP") and query 2 adds a few product-family words. Still
  // exactly two queries at most — better targeted, not more of them.
  const brand = (query.brand ?? "").trim();
  const sizeSpecs = extractSizeTokens(`${query.model ?? ""} ${query.variant ?? ""}`).map((token) => `${token.value}${token.unit}`);
  const first = [`"${code}"`, brand, sizeSpecs[0] ?? "", "Malaysia price"].filter(Boolean).join(" ");
  const familyWords = (query.model ?? "")
    .split(/\s+/)
    .filter((word) => word.length >= 3 && !QUERY_NOISE_WORDS.has(word.toLowerCase()) && normalizeModelCode(word) !== normalizeModelCode(code) && !/^\d/.test(word))
    .slice(0, 3);
  const second = [`"${code}"`, brand, ...familyWords, "Malaysia buy"].filter(Boolean).join(" ");

  return [first, second].slice(0, MAX_TAVILY_SEARCHES);
}

export interface TavilyRetailUrlDiscoveryDependencies {
  /** Injectable for tests. Defaults to the real Tavily client. */
  search?: typeof searchTavilyWeb;
  env?: TavilySearchEnv;
}

export function createTavilyRetailUrlDiscoveryProvider(deps: TavilyRetailUrlDiscoveryDependencies = {}): RetailUrlDiscoveryProvider {
  const search = deps.search ?? searchTavilyWeb;

  return {
    providerName: "tavily-retail-url-discovery",

    async discoverCandidateUrls(query: RetailUrlDiscoveryQuery, options?: RetailUrlDiscoveryOptions): Promise<RetailUrlDiscoveryResult> {
      const queries = buildTavilySearchQueries(query);
      const queryIndex = options?.queryIndex ?? 1;
      const selectedQuery = queries[queryIndex - 1];

      if (!selectedQuery) {
        return { candidates: [] };
      }

      const result = await search({
        query: selectedQuery,
        country: TAVILY_COUNTRY,
        maxResults: MAX_TAVILY_RESULTS_PER_SEARCH,
        timeoutMs: TAVILY_SEARCH_TIMEOUT_MS,
        env: deps.env,
      });

      // Fails open — a not_configured/timeout/network_error/rate_limited/
      // http_error/invalid_response result simply yields zero candidates for
      // this call; the caller decides what to do next (task: "Broad
      // discovery should fail open").
      if (result.status !== "ok") {
        return { candidates: [] };
      }

      const tokens = tokenize(`${query.brand ?? ""} ${query.model ?? ""} ${query.searchName}`);
      const discoveredAt = new Date().toISOString();
      const seenUrls = new Set<string>();
      const bestPerDomain = new Map<string, { title: string; url: string; score: number }>();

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

      const ranked = [...bestPerDomain.entries()]
        .map(([domain, entry]) => ({ domain, ...entry }))
        .sort((a, b) => b.score - a.score)
        .slice(0, MAX_TAVILY_CANDIDATE_PAGE_FETCHES);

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
