/**
 * Sitemap discovery — walks robots-declared and/or guessed sitemap URLs,
 * following sitemap-index nesting up to a bounded depth, and returns both
 * the sitemap FILES themselves (persisted as `page_type: 'sitemap'` rows)
 * and the leaf content URLs found inside `<urlset>` files.
 *
 * No XML parser dependency: sitemap XML is simple enough (a flat list of
 * `<loc>` elements) that a small regex-based extractor is a genuine
 * "small implementation" (task's own preference over a full XML library),
 * and — deliberately — a regex never throws on malformed input the way a
 * strict parser would; a broken/truncated sitemap just yields fewer (or
 * zero) matches rather than aborting the whole run.
 *
 * Leaf hrefs are returned RAW (not yet normalized/scope-checked/
 * classified) — discover.ts runs every leaf URL, from sitemap or HTML
 * alike, through the exact same normalize -> scope -> robots -> classify
 * pipeline, so that logic lives in exactly one place.
 */

import type { DiscoveryLimits } from "./config";
import type { FetchBudget } from "./fetch";
import { safeFetchText } from "./fetch";
import { normalizeCandidateUrl } from "./url";

export interface SitemapFileEntry {
  url: string;
  discoveredFrom: string | null;
  robotsAllowed: boolean | null;
  /** False when robots disallowed fetching it (never fetched) or the fetch itself failed — either way it is still worth recording that this sitemap reference exists. */
  fetched: boolean;
}

export interface SitemapLeafHref {
  href: string;
  discoveredFrom: string;
}

export interface SitemapWalkIssue {
  url: string;
  message: string;
}

export interface SitemapWalkResult {
  sitemapFiles: SitemapFileEntry[];
  leafHrefs: SitemapLeafHref[];
  blockedByRobots: number;
  issues: SitemapWalkIssue[];
}

const LOC_PATTERN = /<loc>([^<]*)<\/loc>/gi;

function decodeXmlEntities(value: string): string {
  return value
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

/** Never throws — a malformed body simply yields fewer/zero locs. */
function extractLocs(xml: string): string[] {
  const locs: string[] = [];
  let match: RegExpExecArray | null;

  LOC_PATTERN.lastIndex = 0;

  while ((match = LOC_PATTERN.exec(xml)) !== null) {
    const raw = match[1].trim();

    if (raw.length > 0) {
      locs.push(decodeXmlEntities(raw));
    }
  }

  return locs;
}

function isSitemapIndex(xml: string): boolean {
  return /<sitemapindex[\s>]/i.test(xml);
}

interface QueueItem {
  url: string;
  discoveredFrom: string | null;
  depth: number;
}

export interface WalkSitemapsParams {
  seedSitemapUrls: string[];
  hostname: string;
  isAllowed: (pathname: string) => boolean;
  budget: FetchBudget;
  limits: DiscoveryLimits;
}

export async function walkSitemaps(params: WalkSitemapsParams): Promise<SitemapWalkResult> {
  const { hostname, isAllowed, budget, limits } = params;

  const sitemapFiles: SitemapFileEntry[] = [];
  const leafHrefs: SitemapLeafHref[] = [];
  const issues: SitemapWalkIssue[] = [];
  const seenSitemapUrls = new Set<string>();
  let blockedByRobots = 0;

  const queue: QueueItem[] = params.seedSitemapUrls.map((url) => ({ url, discoveredFrom: null, depth: 0 }));

  while (queue.length > 0 && sitemapFiles.length < limits.maxSitemapFiles) {
    const item = queue.shift();

    if (!item) {
      break;
    }

    const normalized = normalizeCandidateUrl(item.url, item.url);

    if (!normalized.ok) {
      issues.push({ url: item.url, message: `Invalid sitemap URL: ${normalized.reason}` });
      continue;
    }

    const normalizedUrl = normalized.value.href;

    if (seenSitemapUrls.has(normalizedUrl)) {
      continue;
    }

    seenSitemapUrls.add(normalizedUrl);

    if (!isAllowed(normalized.value.pathname)) {
      sitemapFiles.push({ url: normalizedUrl, discoveredFrom: item.discoveredFrom, robotsAllowed: false, fetched: false });
      blockedByRobots += 1;
      continue;
    }

    const result = await safeFetchText({
      url: normalizedUrl,
      scopeHostname: hostname,
      acceptedContentTypes: ["text/xml", "application/xml", "application/rss+xml", "text/plain"],
      budget,
      timeoutMs: limits.requestTimeoutMs,
      maxRedirects: limits.maxRedirects,
      maxResponseBytes: limits.maxResponseBytes,
      operation: "discovery",
    });

    if (!result.ok) {
      sitemapFiles.push({ url: normalizedUrl, discoveredFrom: item.discoveredFrom, robotsAllowed: true, fetched: false });
      issues.push({ url: normalizedUrl, message: `Sitemap fetch failed: ${result.reason}` });
      continue;
    }

    sitemapFiles.push({ url: normalizedUrl, discoveredFrom: item.discoveredFrom, robotsAllowed: true, fetched: true });

    const locs = extractLocs(result.text);

    if (isSitemapIndex(result.text)) {
      if (item.depth >= limits.maxSitemapIndexDepth) {
        issues.push({ url: normalizedUrl, message: "Sitemap index nesting depth limit reached" });
        continue;
      }

      for (const loc of locs) {
        if (sitemapFiles.length + queue.length >= limits.maxSitemapFiles) {
          break;
        }

        queue.push({ url: loc, discoveredFrom: normalizedUrl, depth: item.depth + 1 });
      }
    } else {
      for (const loc of locs) {
        leafHrefs.push({ href: loc, discoveredFrom: normalizedUrl });
      }
    }
  }

  return { sitemapFiles, leafHrefs, blockedByRobots, issues };
}
