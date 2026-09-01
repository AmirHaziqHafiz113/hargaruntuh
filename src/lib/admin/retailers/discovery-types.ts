/**
 * View models for the "Discover Site" action and the
 * /admin/sources/[id]/discovery page. Pure types only — no database.
 */

import type { DiscoveryMethod, DiscoveryStatus, PageType } from "@/ingestion/adapters/web-crawl/discovery/types";

export const DISCOVERED_PAGES_PAGE_SIZE_OPTIONS = [25, 50, 100] as const;
export const DEFAULT_DISCOVERED_PAGES_PAGE_SIZE = 25;

export interface AdminDiscoveredPageRow {
  id: string;
  url: string;
  pageType: PageType;
  confidence: number;
  discoveryMethod: DiscoveryMethod;
  discoveryStatus: DiscoveryStatus;
  robotsAllowed: boolean | null;
  lastDiscoveredAt: string;
  /** Deal watcher (src/watcher/*) state — meaningful only for pageType === 'sale' rows (the only ones the watcher ever checks); null for every other page type. */
  lastCheckedAt: string | null;
  lastChangedAt: string | null;
}

export type AdminDiscoveredPagesResult =
  | { status: "ok"; pages: AdminDiscoveredPageRow[]; page: number; pageSize: number; total: number; totalPages: number }
  | { status: "error" };

export interface AdminDiscoverySourceSummary {
  sourceId: string;
  name: string;
  /** Null when the source's configuration could not be parsed as a valid Phase 1 shape — see parseWebCrawlConfiguration. */
  rootUrl: string | null;
}

export type AdminDiscoverySourceResult =
  | { status: "ok"; source: AdminDiscoverySourceSummary }
  | { status: "not_found" }
  | { status: "error" };

/** The safe, count-only summary shown after a "Discover Site" click — never a raw error list beyond the count. */
export interface DiscoverySummary {
  pagesFound: number;
  productCandidates: number;
  categoryCandidates: number;
  saleCandidates: number;
  blocked: number;
  errorCount: number;
}

export type DiscoverSiteActionState =
  | { status: "idle" }
  | { status: "ok"; summary: DiscoverySummary }
  | { status: "error"; message: string };

export const IDLE_DISCOVER_SITE_STATE: DiscoverSiteActionState = { status: "idle" };
