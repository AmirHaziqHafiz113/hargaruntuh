/**
 * Pure click aggregation for /admin/analytics. No database, no Next.js
 * types — takes already-fetched, already-bounded click rows (see
 * queries.ts's own doc for why the fetch itself is bounded) and produces
 * grouped/ranked/percentage results. Every function here is deterministic
 * and side-effect-free, so it's testable without touching Supabase.
 *
 * Percentage is always `0` (never `NaN`/`Infinity`) when there are zero
 * clicks to divide by — see percentageOf.
 */

/** The minimal shape every aggregation function needs from one affiliate_clicks row. */
export interface ClickRecord {
  listingId: string;
  dealId: string | null;
  marketplaceId: string;
  placement: string | null;
  campaign: string | null;
  clickedAt: string;
}

/** 0–100, rounded to one decimal place. `0` when `total` is 0 — never NaN/Infinity. */
export function percentageOf(count: number, total: number): number {
  if (total <= 0) {
    return 0;
  }

  return Math.round((count / total) * 1000) / 10;
}

function latestIso(a: string, b: string): string {
  return new Date(a).getTime() >= new Date(b).getTime() ? a : b;
}

export interface EntityClickSummary {
  id: string;
  clicks: number;
  latestClickAt: string;
}

/** Groups by an arbitrary key (`keyOf`), counting clicks and tracking the latest `clickedAt` per key. Rows where `keyOf` returns null are skipped (e.g. clicks with no deal_id, when aggregating by deal). */
function groupByKey(clicks: readonly ClickRecord[], keyOf: (click: ClickRecord) => string | null): EntityClickSummary[] {
  const byKey = new Map<string, EntityClickSummary>();

  for (const click of clicks) {
    const key = keyOf(click);

    if (key === null) {
      continue;
    }

    const existing = byKey.get(key);

    if (existing) {
      existing.clicks += 1;
      existing.latestClickAt = latestIso(existing.latestClickAt, click.clickedAt);
    } else {
      byKey.set(key, { id: key, clicks: 1, latestClickAt: click.clickedAt });
    }
  }

  return Array.from(byKey.values()).sort((a, b) => b.clicks - a.clicks || a.id.localeCompare(b.id));
}

/** Click count + latest click per LISTING — the base data Top Products enriches with product/listing/marketplace detail. */
export function aggregateByListing(clicks: readonly ClickRecord[]): EntityClickSummary[] {
  return groupByKey(clicks, (click) => click.listingId);
}

/** Click count + latest click per DEAL — clicks with no deal_id are excluded (a click can exist without a deal; it just isn't "deal traffic"). */
export function aggregateByDeal(clicks: readonly ClickRecord[]): EntityClickSummary[] {
  return groupByKey(clicks, (click) => click.dealId);
}

export interface MarketplaceClickSummary {
  marketplaceId: string;
  clicks: number;
  percentage: number;
}

/** Click count + percentage-of-total per marketplace, ranked most-clicked first. */
export function aggregateByMarketplace(clicks: readonly ClickRecord[]): MarketplaceClickSummary[] {
  const total = clicks.length;
  const grouped = groupByKey(clicks, (click) => click.marketplaceId);

  return grouped
    .map((entry) => ({ marketplaceId: entry.id, clicks: entry.clicks, percentage: percentageOf(entry.clicks, total) }))
    .sort((a, b) => b.clicks - a.clicks || a.marketplaceId.localeCompare(b.marketplaceId));
}

export interface LabeledClickSummary {
  /** The real value, or `null` for a row where the field was null/blank — the caller decides how to render that ("Unattributed"), this module never invents copy. */
  label: string | null;
  clicks: number;
  percentage: number;
}

/** Groups by a free-text, nullable field (placement or campaign). A blank string is treated the same as null — both become the `label: null` bucket. */
function aggregateByLabeledField(
  clicks: readonly ClickRecord[],
  fieldOf: (click: ClickRecord) => string | null
): LabeledClickSummary[] {
  const total = clicks.length;
  const grouped = groupByKey(clicks, (click) => {
    const value = fieldOf(click);
    const trimmed = value?.trim();

    return trimmed && trimmed.length > 0 ? trimmed : "__unattributed__";
  });

  return grouped
    .map((entry) => ({
      label: entry.id === "__unattributed__" ? null : entry.id,
      clicks: entry.clicks,
      percentage: percentageOf(entry.clicks, total),
    }))
    .sort((a, b) => b.clicks - a.clicks || (a.label ?? "").localeCompare(b.label ?? ""));
}

export function aggregateByPlacement(clicks: readonly ClickRecord[]): LabeledClickSummary[] {
  return aggregateByLabeledField(clicks, (click) => click.placement);
}

export function aggregateByCampaign(clicks: readonly ClickRecord[]): LabeledClickSummary[] {
  return aggregateByLabeledField(clicks, (click) => click.campaign);
}

/** Every distinct, non-blank placement value present — for populating the placement filter's own options from real data only (never a hardcoded list). */
export function distinctPlacements(clicks: readonly ClickRecord[]): string[] {
  return aggregateByPlacement(clicks)
    .map((entry) => entry.label)
    .filter((label): label is string => label !== null);
}

export function distinctCampaigns(clicks: readonly ClickRecord[]): string[] {
  return aggregateByCampaign(clicks)
    .map((entry) => entry.label)
    .filter((label): label is string => label !== null);
}

/** Count of distinct listing_ids across the given clicks. */
export function countUniqueListings(clicks: readonly ClickRecord[]): number {
  return new Set(clicks.map((click) => click.listingId)).size;
}
