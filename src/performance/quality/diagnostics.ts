/**
 * Data-quality diagnostics for the attribution graph, with a deterministic readiness status. It only inspects what was
 * loaded; every count is a real count of flagged rows, never an estimate.
 */

import { QUALITY } from "../policies/thresholds";
import { classifyPostStatus } from "../marketing/posts";
import { looksLikeCampaignId } from "../attribution/graph";
import type { AttributedClick, AttributionFlag, AttributionQuality, PerformanceInput, ReadinessStatus } from "../types";

export interface QualityReport {
  status: ReadinessStatus;
  totalClicks: number;
  byQuality: Record<AttributionQuality, number>;
  attributedPct: number | null;
  unattributedPct: number | null;
  orphanCampaignPct: number | null;
  flagCounts: Partial<Record<AttributionFlag, number>>;
  /** Social-post side problems. */
  posts: {
    publishedWithoutTimestamp: number;
    postsMissingDeal: number;
    postsReferencingMissingDeal: number;
    staleMarketingMetadata: number;
    publishedBeforeCreated: number;
  };
  /** Discovery side problems. */
  discovery: { selectionsWithoutImportRun: number; selectionsWithoutListings: number };
  impossibleOrdering: number;
  truncated: boolean;
  notes: string[];
}

const pct = (n: number, d: number): number | null => (d === 0 ? null : Math.round((n / d) * 1000) / 10);

export function buildQualityReport(input: PerformanceInput, attributed: readonly AttributedClick[]): QualityReport {
  const byQuality: Record<AttributionQuality, number> = { FULL: 0, PARTIAL: 0, MINIMAL: 0, UNATTRIBUTED: 0 };
  const flagCounts: Partial<Record<AttributionFlag, number>> = {};

  for (const entry of attributed) {
    byQuality[entry.quality] += 1;

    for (const flag of entry.flags) flagCounts[flag] = (flagCounts[flag] ?? 0) + 1;
  }

  const total = attributed.length;
  const campaignClicks = attributed.filter((entry) => looksLikeCampaignId(entry.click.campaign)).length;
  const orphans = flagCounts.orphan_campaign ?? 0;
  const impossibleOrdering = (flagCounts.click_before_publish ?? 0) + attributed.filter((entry) => entry.post?.publishedAt && entry.post.createdAt && Date.parse(entry.post.publishedAt) < Date.parse(entry.post.createdAt)).length;

  const posts = {
    publishedWithoutTimestamp: input.posts.filter((post) => post.status === "published" && post.publishedAt === null).length,
    postsMissingDeal: input.posts.filter((post) => post.dealId === null).length,
    postsReferencingMissingDeal: input.posts.filter((post) => post.dealId !== null && !input.deals.has(post.dealId)).length,
    staleMarketingMetadata: input.posts.filter((post) => post.generationSource === "automated" && post.angle === null && classifyPostStatus(post) !== "REJECTED").length,
    publishedBeforeCreated: input.posts.filter((post) => post.publishedAt !== null && Date.parse(post.publishedAt) < Date.parse(post.createdAt)).length,
  };

  const discovery = {
    selectionsWithoutImportRun: input.selections.filter((selection) => selection.importRunId === null).length,
    selectionsWithoutListings: input.selections.filter((selection) => selection.listingIds.length === 0).length,
  };

  const orphanPct = pct(orphans, campaignClicks);
  const notes: string[] = [...input.loadWarnings];

  if (input.clicksTruncated) notes.push("Click rows were truncated at the safety limit; breakdowns use the newest rows. Totals come from exact counts.");
  if (!input.capabilities.marketingColumns) notes.push("Marketing columns (migration 0034) are not available: angle / variant analysis is unavailable.");
  if (!input.capabilities.productOnClicks) notes.push("Click product/source columns (migration 0027) are not available: attribution is limited.");
  if (impossibleOrdering > 0) notes.push(`${impossibleOrdering} click/post timestamp ordering problem(s).`);

  let status: ReadinessStatus;

  if (total < QUALITY.MIN_CLICKS_FOR_STATUS) status = "INSUFFICIENT_DATA";
  else if ((pct(byQuality.UNATTRIBUTED, total) ?? 0) > QUALITY.DEGRADED_MAX_UNATTRIBUTED_PCT || (orphanPct ?? 0) > QUALITY.DEGRADED_MAX_ORPHAN_PCT || impossibleOrdering > total * 0.1) status = "DEGRADED";
  else if ((pct(byQuality.UNATTRIBUTED, total) ?? 0) > QUALITY.HEALTHY_MAX_UNATTRIBUTED_PCT || (orphanPct ?? 0) > QUALITY.HEALTHY_MAX_ORPHAN_PCT || impossibleOrdering > 0 || input.loadWarnings.length > 0) status = "PARTIAL";
  else status = "HEALTHY";

  return { status, totalClicks: total, byQuality, attributedPct: pct(byQuality.FULL + byQuality.PARTIAL, total), unattributedPct: pct(byQuality.UNATTRIBUTED, total), orphanCampaignPct: orphanPct, flagCounts, posts, discovery, impossibleOrdering, truncated: input.clicksTruncated, notes };
}
