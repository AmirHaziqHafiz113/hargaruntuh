import { assessConfidence } from "../policies/confidence";
import { DISCOVERY } from "../policies/thresholds";
import type { AttributedClick, LearningSignal, SelectionRow } from "../types";

const RECENT_MS = 14 * 86_400_000;

interface Group {
  key: string;
  label: string;
  selections: SelectionRow[];
  listings: number;
  clicks: number;
  days: Set<string>;
  recentClicks: number;
}

/**
 * Smart Discovery targets whose persisted listings attract more / fewer clicks per listing than the other targets'.
 * Link: discovery_selections.outcome.listingIds -> affiliate_clicks.listing_id. Read-only; never touches Stage 10.
 */
export function discoverySignals(selections: readonly SelectionRow[], attributed: readonly AttributedClick[], now: Date): LearningSignal[] {
  const clicksByListing = new Map<string, string[]>();

  for (const entry of attributed) {
    const list = clicksByListing.get(entry.click.listingId) ?? [];

    list.push(entry.click.clickedAt);
    clicksByListing.set(entry.click.listingId, list);
  }

  const groups = new Map<string, Group>();

  for (const selection of selections) {
    if (selection.listingIds.length === 0) continue;

    const key = selection.targetId ?? selection.keyword;
    const group = groups.get(key) ?? { key, label: selection.keyword, selections: [], listings: 0, clicks: 0, days: new Set<string>(), recentClicks: 0 };

    group.selections.push(selection);
    group.listings += selection.listingIds.length;

    for (const listingId of selection.listingIds) {
      for (const at of clicksByListing.get(listingId) ?? []) {
        group.clicks += 1;
        group.days.add(at.slice(0, 10));
        if (Date.parse(at) >= now.getTime() - RECENT_MS) group.recentClicks += 1;
      }
    }

    groups.set(key, group);
  }

  const all = [...groups.values()];
  const out: LearningSignal[] = [];

  for (const group of all) {
    if (group.selections.length < DISCOVERY.MIN_SELECTIONS_PER_TARGET) continue;

    const others = all.filter((other) => other.key !== group.key);
    const otherListings = others.reduce((sum, g) => sum + g.listings, 0);
    const otherClicks = others.reduce((sum, g) => sum + g.clicks, 0);

    if (otherListings === 0 || otherClicks === 0) continue;

    const groupRate = group.clicks / group.listings;
    const otherRate = otherClicks / otherListings;
    const ratio = groupRate / otherRate;
    const high = ratio >= DISCOVERY.HIGH_RATIO;
    const low = ratio <= DISCOVERY.LOW_RATIO;

    if (!high && !low) continue;

    const perSelection = group.selections.map((selection) => selection.listingIds.reduce((sum, id) => sum + (clicksByListing.get(id)?.length ?? 0), 0) / selection.listingIds.length);
    const consistency = perSelection.filter((rate) => (high ? rate >= otherRate : rate <= otherRate)).length / perSelection.length;
    const confidence = assessConfidence({ sample: group.clicks + otherClicks, entities: group.selections.length, distinctDays: group.days.size, consistency, recentShare: group.clicks > 0 ? group.recentClicks / group.clicks : 0 });

    if (confidence === "INSUFFICIENT_DATA") continue;

    const type = high ? "DISCOVERY_TARGET_HIGH_INTEREST" : "DISCOVERY_TARGET_LOW_INTEREST";

    out.push({
      kind: "OBSERVATION",
      id: `${type}:${group.key}`,
      type,
      entity: { kind: "discovery_target", key: group.key, label: group.label },
      confidence,
      evidence: {
        window: "listings persisted by scheduled discovery runs (last 90 days) and their affiliate clicks",
        sampleSize: group.clicks + otherClicks,
        entities: group.selections.length,
        distinctDays: group.days.size,
        metrics: { targetListings: group.listings, targetClicks: group.clicks, clicksPerListing: Math.round(groupRate * 100) / 100, otherClicksPerListing: Math.round(otherRate * 100) / 100, ratio: Math.round(ratio * 100) / 100 },
      },
      statement: `Listings found by the discovery target "${group.label}" are associated with ${high ? "more" : "fewer"} clicks per listing (${Math.round(groupRate * 100) / 100}) than other targets' listings (${Math.round(otherRate * 100) / 100}). Clicks only; association, not a measure of deal quality.`,
    });
  }

  return out;
}
