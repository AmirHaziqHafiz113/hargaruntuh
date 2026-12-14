/**
 * Click intelligence: counts of REAL affiliate click events along every dimension the data supports. Clicks are all
 * there is — no impressions, so no CTR; no purchase data, so no conversion, revenue, EPC or ROI.
 */

import { findRetailerByHostname, findRetailerByName } from "@/retailers/registry";

import { LIMITS, MYT_OFFSET_MS } from "../policies/thresholds";
import type { AttributedClick } from "../types";

const DAY_MS = 86_400_000;

export type ClickDimension = "deal" | "product" | "listing" | "merchant" | "marketplace" | "campaign" | "source" | "platform" | "post" | "angle" | "variant" | "category" | "discovery_target" | "retailer" | "acquisition_source" | "hour_myt" | "weekday_myt";

export interface DimensionRow {
  key: string;
  label: string;
  clicks: number;
  distinctDays: number;
  distinctProducts: number;
  firstAt: string;
  lastAt: string;
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export const mytHour = (iso: string): number => new Date(Date.parse(iso) + MYT_OFFSET_MS).getUTCHours();
export const mytWeekday = (iso: string): number => new Date(Date.parse(iso) + MYT_OFFSET_MS).getUTCDay();
export const dayKey = (iso: string): string => iso.slice(0, 10);

/** The (key, label) a click contributes to a dimension, or null when that dimension is unknown for the click. */
export function dimensionOf(entry: AttributedClick, dimension: ClickDimension): { key: string; label: string } | null {
  const { click, listing, post, deal, selection } = entry;

  switch (dimension) {
    case "deal":
      return click.dealId ?? deal?.id ? { key: (click.dealId ?? deal!.id), label: listing?.productName ?? (click.dealId ?? deal!.id).slice(0, 8) } : null;
    case "product": {
      const id = click.productId ?? listing?.productId;

      return id ? { key: id, label: listing?.productName ?? id.slice(0, 8) } : null;
    }
    case "listing":
      return { key: click.listingId, label: listing?.productName ?? click.listingId.slice(0, 8) };
    case "merchant":
      return listing?.merchantName ? { key: listing.merchantName, label: listing.merchantName } : null;
    case "marketplace":
      return listing ? { key: listing.marketplaceId, label: listing.marketplaceName } : null;
    case "campaign":
      return click.campaign ? { key: click.campaign, label: click.campaign.length > 12 ? `${click.campaign.slice(0, 8)}…` : click.campaign } : null;
    case "source":
      return click.source ? { key: click.source, label: click.source } : null;
    case "platform": {
      const platform = post?.platform ?? click.source;

      return platform ? { key: platform, label: platform } : null;
    }
    case "post":
      return post ? { key: post.id, label: `${post.platform} · ${post.id.slice(0, 8)}` } : null;
    case "angle":
      return post?.angle ? { key: post.angle, label: post.angle } : null;
    case "variant":
      return post?.variant ? { key: post.variant, label: post.variant } : null;
    case "category":
      return listing?.category ? { key: listing.category, label: listing.category } : null;
    case "retailer": {
      // Stage 14 registry identity (so Senheng/SenQ/Shopee read as retailers, not raw marketplace rows); unregistered
      // marketplaces keep their own name.
      if (!listing) return null;

      const def = findRetailerByName(listing.marketplaceName) ?? findRetailerByName(listing.merchantName) ?? findRetailerByHostname(listing.merchantName);

      return def ? { key: def.id, label: def.displayName } : { key: `m:${listing.marketplaceName}`, label: listing.marketplaceName };
    }
    case "acquisition_source":
      return selection ? { key: selection.dataSource ?? "unknown", label: selection.dataSource ?? "unknown source" } : null;
    case "discovery_target":
      return selection ? { key: selection.targetId ?? selection.keyword, label: selection.keyword } : null;
    case "hour_myt":
      return { key: String(mytHour(click.clickedAt)), label: `${String(mytHour(click.clickedAt)).padStart(2, "0")}:00` };
    case "weekday_myt":
      return { key: String(mytWeekday(click.clickedAt)), label: WEEKDAYS[mytWeekday(click.clickedAt)] };
  }
}

/** Top-N rows of a dimension, most clicks first (ties by key for determinism). Bounded by LIMITS.TOP_N unless asked. */
export function aggregateBy(entries: readonly AttributedClick[], dimension: ClickDimension, limit: number = LIMITS.TOP_N): DimensionRow[] {
  const groups = new Map<string, { label: string; clicks: number; days: Set<string>; products: Set<string>; first: string; last: string }>();

  for (const entry of entries) {
    const dim = dimensionOf(entry, dimension);

    if (!dim) continue;

    const productId = entry.click.productId ?? entry.listing?.productId;
    const group = groups.get(dim.key) ?? { label: dim.label, clicks: 0, days: new Set<string>(), products: new Set<string>(), first: entry.click.clickedAt, last: entry.click.clickedAt };

    group.clicks += 1;
    group.days.add(dayKey(entry.click.clickedAt));
    if (productId) group.products.add(productId);
    if (entry.click.clickedAt < group.first) group.first = entry.click.clickedAt;
    if (entry.click.clickedAt > group.last) group.last = entry.click.clickedAt;
    groups.set(dim.key, group);
  }

  return [...groups.entries()]
    .map(([key, g]) => ({ key, label: g.label, clicks: g.clicks, distinctDays: g.days.size, distinctProducts: g.products.size, firstAt: g.first, lastAt: g.last }))
    .sort((a, b) => b.clicks - a.clicks || a.key.localeCompare(b.key))
    .slice(0, limit);
}

/** Clicks per UTC day for the last `days` days (zero-filled), oldest first. */
export function clicksPerDay(entries: readonly AttributedClick[], now: Date, days: number): Array<{ day: string; clicks: number }> {
  const counts = new Map<string, number>();

  for (const entry of entries) counts.set(dayKey(entry.click.clickedAt), (counts.get(dayKey(entry.click.clickedAt)) ?? 0) + 1);

  return Array.from({ length: days }, (_, i) => {
    const day = new Date(now.getTime() - (days - 1 - i) * DAY_MS).toISOString().slice(0, 10);

    return { day, clicks: counts.get(day) ?? 0 };
  });
}

/** Click velocity: the last 24h against the average day of the 7 days before it. Null baseline = nothing to compare with. */
export function clickVelocity(entries: readonly AttributedClick[], now: Date): { last24h: number; baselinePerDay: number | null; ratio: number | null } {
  const end = now.getTime();
  let last24h = 0;
  let before = 0;

  for (const entry of entries) {
    const t = Date.parse(entry.click.clickedAt);

    if (t > end - DAY_MS && t <= end) last24h += 1;
    else if (t > end - 8 * DAY_MS && t <= end - DAY_MS) before += 1;
  }

  const baselinePerDay = before > 0 ? Math.round((before / 7) * 10) / 10 : null;

  return { last24h, baselinePerDay, ratio: baselinePerDay !== null && baselinePerDay > 0 ? Math.round((last24h / baselinePerDay) * 100) / 100 : null };
}
