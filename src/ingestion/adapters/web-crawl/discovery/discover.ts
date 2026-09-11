/**
 * discoverRetailerSite — the Discovery Provider (task item 8). Provider-
 * neutral: takes a resolved target (data source id, root URL, hostname)
 * and limits, does the whole discovery workflow, and persists the result.
 * Nothing here loads a `data_sources` row itself — that is
 * src/operations/retailers/discovery-runner.ts's job (the "Discovery
 * Runner", item 12), which is the only caller.
 *
 * Flow: robots.txt -> sitemap walk (declared or guessed, bounded, indexes
 * followed to a bounded depth) -> bounded HTML fallback (only when
 * sitemaps yielded few content URLs) -> classify every leaf URL by path
 * evidence only -> batched persist.
 *
 * Does NOT implement RetailerCatalogProvider (Phase 3) — no page is ever
 * fetched for its PRODUCT content, only for its robots/sitemap/link
 * structure. Does NOT touch products/merchants/listings/price_history.
 */

import "server-only";

import { DEFAULT_DISCOVERY_LIMITS, HTML_FALLBACK_THRESHOLD, type DiscoveryLimits } from "./config";
import type { FetchBudget } from "./fetch";
import { safeFetchText } from "./fetch";
import { classifyPageUrl } from "./classify";
import { fetchRobots } from "./robots";
import { upsertDiscoveredPages } from "./repository";
import { extractHrefs } from "./html-links";
import { walkSitemaps } from "./sitemap";
import { isLikelyNonPageResource, isWithinSourceRootPath, isWithinSourceScope, normalizeCandidateUrl } from "./url";
import type { DiscoverRetailerSiteResult, DiscoveredPageCandidate, DiscoveryIssue, DiscoveryMethod } from "./types";

const MAX_REPORTED_ISSUES = 20;
const HTML_ACCEPTED_CONTENT_TYPES = ["text/html", "application/xhtml+xml"];

export interface DiscoveryTarget {
  dataSourceId: string;
  rootUrl: string;
  hostname: string;
}

function emptyResult(errors: DiscoveryIssue[], requestsUsed = 0): DiscoverRetailerSiteResult {
  return {
    pagesDiscovered: 0,
    pagesInserted: 0,
    pagesUpdated: 0,
    blockedByRobots: 0,
    productCandidates: 0,
    categoryCandidates: 0,
    saleCandidates: 0,
    rootScopeUrlsSeen: 0,
    rootScopeUrlsAccepted: 0,
    rootScopeUrlsRejected: 0,
    requestsUsed,
    discoveryDeferred: false,
    errors: errors.slice(0, MAX_REPORTED_ISSUES),
  };
}

type ResolvedCandidate =
  | { kind: "accepted"; candidate: DiscoveredPageCandidate }
  | { kind: "rejected"; reason: "invalid_url" | "cross_host" | "out_of_root_scope" | "asset" };

/**
 * The ONE pipeline every leaf URL — from a sitemap `<loc>` or an HTML
 * `<a href>` alike — goes through: resolve (possibly relative) -> validate/
 * normalize (src/lib/net/url-safety.ts, via url.ts) -> hostname scope check
 * -> retailer root-PATH scope check (isWithinSourceRootPath, task's own
 * "filter sitemap URLs through the SAME source-scope function BEFORE
 * classification/storage" requirement — this is that one choke point,
 * covering sitemap leaf hrefs and HTML fallback links alike) -> asset
 * filter -> robots check -> classify. A URL out of scope, malformed, or
 * pointing at a static asset is dropped silently (expected on virtually
 * every real page — not worth an issue entry); everything else is
 * persisted, `blocked` when robots disallows it, `discovered` otherwise.
 */
function resolveCandidate(
  rawHref: string,
  baseUrl: string,
  hostname: string,
  rootPathname: string,
  isAllowed: (pathname: string) => boolean,
  discoveryMethod: DiscoveryMethod,
  discoveredFrom: string | null
): ResolvedCandidate {
  const normalized = normalizeCandidateUrl(rawHref, baseUrl);

  if (!normalized.ok) {
    return { kind: "rejected", reason: "invalid_url" };
  }

  if (!isWithinSourceScope(normalized.value.hostname, hostname)) {
    return { kind: "rejected", reason: "cross_host" };
  }

  if (!isWithinSourceRootPath(normalized.value.pathname, rootPathname)) {
    return { kind: "rejected", reason: "out_of_root_scope" };
  }

  if (isLikelyNonPageResource(normalized.value.pathname)) {
    return { kind: "rejected", reason: "asset" };
  }

  const allowed = isAllowed(normalized.value.pathname);
  const classification = classifyPageUrl(normalized.value.pathname);

  return {
    kind: "accepted",
    candidate: {
      rawUrl: rawHref,
      normalizedUrl: normalized.value.href,
      hostname: normalized.value.hostname,
      classification,
      discoveryMethod,
      discoveredFrom,
      robotsAllowed: allowed,
      discoveryStatus: allowed ? "discovered" : "blocked",
    },
  };
}

function addCandidate(map: Map<string, DiscoveredPageCandidate>, candidate: DiscoveredPageCandidate): void {
  if (!map.has(candidate.normalizedUrl)) {
    map.set(candidate.normalizedUrl, candidate);
  }
}

export async function discoverRetailerSite(
  target: DiscoveryTarget,
  limits: DiscoveryLimits = DEFAULT_DISCOVERY_LIMITS
): Promise<DiscoverRetailerSiteResult> {
  let origin: string;
  let originUrl: URL;

  try {
    originUrl = new URL(target.rootUrl);
    origin = originUrl.origin;
  } catch {
    return emptyResult([{ stage: "robots", url: target.rootUrl, message: "Configured root URL is invalid" }]);
  }

  const budget: FetchBudget = { remaining: limits.maxRequestsPerRun };
  const issues: DiscoveryIssue[] = [];
  // task's own "report how many were seen / acceptedInScope / rejectedOutOfScope"
  // requirement — counts every href resolveCandidate evaluates (sitemap
  // leaves AND HTML fallback links alike, the one shared choke point),
  // tracking specifically the root-PATH scope decision (never conflated
  // with a cross-host or malformed-URL rejection, which have their own
  // reasons and are not "out of scope" in the retailer-root-path sense).
  const rootPathname = originUrl.pathname.length > 0 ? originUrl.pathname : "/";
  let rootScopeUrlsSeen = 0;
  let rootScopeUrlsAccepted = 0;
  let rootScopeUrlsRejected = 0;

  function trackedResolveCandidate(
    rawHref: string,
    baseUrl: string,
    hostname: string,
    isAllowed: (pathname: string) => boolean,
    discoveryMethod: DiscoveryMethod,
    discoveredFrom: string | null
  ): ResolvedCandidate {
    const resolved = resolveCandidate(rawHref, baseUrl, hostname, rootPathname, isAllowed, discoveryMethod, discoveredFrom);

    rootScopeUrlsSeen += 1;

    if (resolved.kind === "rejected" && resolved.reason === "out_of_root_scope") {
      rootScopeUrlsRejected += 1;
    } else {
      rootScopeUrlsAccepted += 1;
    }

    return resolved;
  }

  const robots = await fetchRobots(origin, target.hostname, budget, limits);

  if (robots.status === "unreachable") {
    issues.push({
      stage: "robots",
      url: `${origin}/robots.txt`,
      message: "robots.txt could not be confirmed — discovery stopped for this run (conservative policy)",
    });

    return emptyResult(issues, limits.maxRequestsPerRun - budget.remaining);
  }

  const isAllowed = robots.status === "allowed_all" ? () => true : robots.isAllowed;
  const declaredSitemaps = robots.status === "parsed" ? robots.sitemaps : [];
  const seedSitemapUrls = declaredSitemaps.length > 0 ? declaredSitemaps : [`${origin}/sitemap.xml`];

  const sitemapWalk = await walkSitemaps({ seedSitemapUrls, hostname: target.hostname, isAllowed, budget, limits });

  for (const issue of sitemapWalk.issues) {
    issues.push({ stage: "sitemap", url: issue.url, message: issue.message });
  }

  const candidates = new Map<string, DiscoveredPageCandidate>();
  let blockedByRobots = sitemapWalk.blockedByRobots;
  let sitemapContentUrlCount = 0;

  for (const file of sitemapWalk.sitemapFiles) {
    addCandidate(candidates, {
      rawUrl: file.url,
      normalizedUrl: file.url,
      hostname: target.hostname,
      classification: { pageType: "sitemap", confidence: 0.9, reason: "Discovered via robots.txt/sitemap walk" },
      discoveryMethod: file.discoveredFrom === null ? "root" : "sitemap",
      discoveredFrom: file.discoveredFrom,
      robotsAllowed: file.robotsAllowed,
      discoveryStatus: file.robotsAllowed === false ? "blocked" : "discovered",
    });
  }

  for (const leaf of sitemapWalk.leafHrefs) {
    if (candidates.size >= limits.maxUrlsDiscovered) {
      break;
    }

    const resolved = trackedResolveCandidate(leaf.href, leaf.discoveredFrom, target.hostname, isAllowed, "sitemap", leaf.discoveredFrom);

    if (resolved.kind === "rejected") {
      continue;
    }

    sitemapContentUrlCount += 1;

    if (resolved.candidate.discoveryStatus === "blocked") {
      blockedByRobots += 1;
    }

    addCandidate(candidates, resolved.candidate);
  }

  // Root-page HTML fallback (task item 6) — only "when necessary": sitemaps
  // were unreachable/empty or yielded too few real content URLs. Bounded to
  // `limits.maxHtmlPages` total fetches (root + a shallow one-level
  // follow-up of its own links), never a general recursive crawl.
  if (sitemapContentUrlCount < HTML_FALLBACK_THRESHOLD && limits.maxHtmlPages > 0) {
    if (isAllowed(rootPathname)) {
      const rootFetch = await safeFetchText({
        url: target.rootUrl,
        scopeHostname: target.hostname,
        acceptedContentTypes: HTML_ACCEPTED_CONTENT_TYPES,
        budget,
        timeoutMs: limits.requestTimeoutMs,
        maxRedirects: limits.maxRedirects,
        maxResponseBytes: limits.maxResponseBytes,
        operation: "discovery",
      });

      if (!rootFetch.ok) {
        issues.push({ stage: "html", url: target.rootUrl, message: `Root page fetch failed: ${rootFetch.reason}` });
      } else {
        const rootCandidate = trackedResolveCandidate(rootFetch.url, rootFetch.url, target.hostname, isAllowed, "root", null);

        if (rootCandidate.kind === "accepted") {
          addCandidate(candidates, rootCandidate.candidate);
        }

        let htmlPagesFetched = 1;
        // Deal-first discovery priority (task section 2): every non-blocked
        // root-page link is collected first, THEN sorted so a `sale`-typed
        // candidate (classify.ts's existing promo/clearance/deal token
        // match — /hot-deals/, /clearance/, /warehouse-sale/, ...) is
        // followed BEFORE an ordinary catalogue link, rather than whichever
        // happened to appear first in the root page's own DOM order. Still
        // capped at the exact same `maxHtmlPages - 1` budget as before —
        // this changes WHICH links get that budget, never how much budget
        // exists.
        const followUpCandidates: DiscoveredPageCandidate[] = [];

        for (const href of extractHrefs(rootFetch.text, limits.maxLinksPerHtmlPage)) {
          if (candidates.size >= limits.maxUrlsDiscovered) {
            break;
          }

          const resolved = trackedResolveCandidate(href, rootFetch.url, target.hostname, isAllowed, "link", rootFetch.url);

          if (resolved.kind === "rejected") {
            continue;
          }

          if (resolved.candidate.discoveryStatus === "blocked") {
            blockedByRobots += 1;
          } else {
            followUpCandidates.push(resolved.candidate);
          }

          addCandidate(candidates, resolved.candidate);
        }

        const followUpUrls = [...followUpCandidates]
          .sort((a, b) => {
            const aSale = a.classification.pageType === "sale" ? 0 : 1;
            const bSale = b.classification.pageType === "sale" ? 0 : 1;

            return aSale - bSale;
          })
          .slice(0, limits.maxHtmlPages - 1)
          .map((candidate) => candidate.normalizedUrl);

        for (const followUpUrl of followUpUrls) {
          if (htmlPagesFetched >= limits.maxHtmlPages || budget.remaining <= 0) {
            break;
          }

          const followUpFetch = await safeFetchText({
            url: followUpUrl,
            scopeHostname: target.hostname,
            acceptedContentTypes: HTML_ACCEPTED_CONTENT_TYPES,
            budget,
            timeoutMs: limits.requestTimeoutMs,
            maxRedirects: limits.maxRedirects,
            maxResponseBytes: limits.maxResponseBytes,
            operation: "discovery",
          });

          htmlPagesFetched += 1;

          if (!followUpFetch.ok) {
            issues.push({ stage: "html", url: followUpUrl, message: `Fallback page fetch failed: ${followUpFetch.reason}` });
            continue;
          }

          for (const href of extractHrefs(followUpFetch.text, limits.maxLinksPerHtmlPage)) {
            if (candidates.size >= limits.maxUrlsDiscovered) {
              break;
            }

            const resolved = trackedResolveCandidate(href, followUpFetch.url, target.hostname, isAllowed, "link", followUpFetch.url);

            if (resolved.kind === "rejected") {
              continue;
            }

            if (resolved.candidate.discoveryStatus === "blocked") {
              blockedByRobots += 1;
            }

            addCandidate(candidates, resolved.candidate);
          }
        }
      }
    } else {
      blockedByRobots += 1;
    }
  }

  const finalCandidates = Array.from(candidates.values()).slice(0, limits.maxUrlsDiscovered);
  const { inserted, updated } = await upsertDiscoveredPages(target.dataSourceId, finalCandidates);

  return {
    pagesDiscovered: finalCandidates.length,
    pagesInserted: inserted,
    pagesUpdated: updated,
    blockedByRobots,
    productCandidates: finalCandidates.filter((c) => c.classification.pageType === "product").length,
    categoryCandidates: finalCandidates.filter((c) => c.classification.pageType === "category").length,
    saleCandidates: finalCandidates.filter((c) => c.classification.pageType === "sale").length,
    rootScopeUrlsSeen,
    rootScopeUrlsAccepted,
    rootScopeUrlsRejected,
    // budget.remaining <= 0 means this run's OWN request ceiling
    // (limits.maxRequestsPerRun — possibly a caller-reduced share of a
    // larger shared budget, see scan-budget.ts) was the reason lower-
    // priority sitemap/HTML-followup exploration stopped, not merely that
    // there was nothing left to discover.
    requestsUsed: limits.maxRequestsPerRun - budget.remaining,
    discoveryDeferred: budget.remaining <= 0,
    errors: issues.slice(0, MAX_REPORTED_ISSUES),
  };
}
