import { assessConfidence } from "../policies/confidence";
import { groupPosts, type GroupPerformance, type PostPerformance } from "./posts";
import type { ConfidenceLevel, PerformanceInput, PostRow } from "../types";

export interface CrossRow extends GroupPerformance {
  confidence: ConfidenceLevel;
}

/** Category / merchant of a post, resolved through its deal's listing (only what the loaded rows really link). */
export function postContext(post: PostRow, input: Pick<PerformanceInput, "deals" | "listings">): { category: string | null; merchant: string | null } {
  const deal = post.dealId ? input.deals.get(post.dealId) : undefined;
  const listing = deal ? input.listings.get(deal.listingId) : undefined;

  return { category: listing?.category ?? null, merchant: listing?.merchantName ?? listing?.marketplaceName ?? null };
}

function withConfidence(rows: GroupPerformance[]): CrossRow[] {
  return rows.map((row) => ({ ...row, confidence: assessConfidence({ sample: row.clicks, entities: row.posts, distinctDays: row.distinctDays, consistency: 1, recentShare: row.recentShare }) }));
}

/** Descriptive cross-tabs (no signals are emitted from them): category x angle and merchant x platform. */
export function crossTables(performances: readonly PostPerformance[], input: Pick<PerformanceInput, "deals" | "listings" | "now">): { categoryAngle: CrossRow[]; merchantPlatform: CrossRow[] } {
  const categoryAngle = groupPosts(performances, (post) => {
    const { category } = postContext(post, input);

    return category && post.angle ? { key: `${category}|${post.angle}`, label: `${category} × ${post.angle}` } : null;
  }, input.now);
  const merchantPlatform = groupPosts(performances, (post) => {
    const { merchant } = postContext(post, input);

    return merchant ? { key: `${merchant}|${post.platform}`, label: `${merchant} × ${post.platform}` } : null;
  }, input.now);

  return { categoryAngle: withConfidence(categoryAngle).slice(0, 10), merchantPlatform: withConfidence(merchantPlatform).slice(0, 10) };
}
