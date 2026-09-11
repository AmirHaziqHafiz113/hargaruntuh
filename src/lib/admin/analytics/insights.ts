/**
 * Deterministic, fact-only summary sentences for the Overview tab's
 * "Insights" section (task section 21). No AI/DeepSeek call, no
 * speculative advice — every sentence is a plain arithmetic fact computed
 * from already-fetched analytics data, and a fact is omitted entirely
 * (never fabricated as "0%" or "N/A") when its underlying data doesn't
 * exist for the current range.
 */

import type { AdminAnalyticsLabeledEntry, AdminAnalyticsMarketplaceEntry, AdminAnalyticsSummary } from "./types";

export interface AnalyticsInsightsInput {
  sourceBreakdown: AdminAnalyticsLabeledEntry[] | null;
  deviceBreakdown: AdminAnalyticsLabeledEntry[] | null;
  marketplaceBreakdown: AdminAnalyticsMarketplaceEntry[] | null;
  topProduct: AdminAnalyticsSummary["topProduct"];
}

function topShareSentence(entries: readonly AdminAnalyticsLabeledEntry[] | null, unattributedLabel: string, subject: string): string | null {
  if (entries === null || entries.length === 0) {
    return null;
  }

  const top = entries[0];

  if (top.clicks <= 0) {
    return null;
  }

  const label = top.label ?? unattributedLabel;

  return `${label} generated ${top.percentage.toFixed(0)}% of ${subject} this period.`;
}

/** Order: source mix, device mix, top marketplace, top product — each independently optional. */
export function buildAnalyticsInsights(input: AnalyticsInsightsInput): string[] {
  const insights: string[] = [];

  const sourceSentence = topShareSentence(input.sourceBreakdown, "Direct/unattributed traffic", "clicks");

  if (sourceSentence) {
    insights.push(sourceSentence);
  }

  const deviceSentence = topShareSentence(input.deviceBreakdown, "Unknown-device traffic", "clicks");

  if (deviceSentence) {
    insights.push(deviceSentence);
  }

  const topMarketplace = input.marketplaceBreakdown?.[0] ?? null;

  if (topMarketplace && topMarketplace.clicks > 0) {
    insights.push(`${topMarketplace.marketplaceName} generated ${topMarketplace.percentage.toFixed(0)}% of clicks this period.`);
  }

  if (input.topProduct) {
    insights.push(`${input.topProduct.name} received the most affiliate clicks this period.`);
  }

  return insights;
}
