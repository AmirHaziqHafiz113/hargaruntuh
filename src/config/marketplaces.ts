import type { Marketplace, MarketplaceInfo } from "@/types";

/** Display metadata only. No marketplace integration exists yet. */
export const marketplaces: Record<Marketplace, MarketplaceInfo> = {
  shopee: {
    id: "shopee",
    label: "Shopee",
    badgeClass: "bg-orange-50 text-orange-700 ring-orange-200",
  },
  lazada: {
    id: "lazada",
    label: "Lazada",
    badgeClass: "bg-indigo-50 text-indigo-700 ring-indigo-200",
  },
  "tiktok-shop": {
    id: "tiktok-shop",
    label: "TikTok Shop",
    badgeClass: "bg-slate-100 text-slate-800 ring-slate-300",
  },
  zalora: {
    id: "zalora",
    label: "Zalora",
    badgeClass: "bg-teal-50 text-teal-700 ring-teal-200",
  },
  other: {
    id: "other",
    label: "Kedai Online",
    badgeClass: "bg-stone-100 text-stone-700 ring-stone-300",
  },
};

/**
 * Marketplaces that actually exist as rows in `marketplaces` and can have
 * real deals. "other" ("Kedai Online") is a display bucket only — offering it
 * as a filter, or a /marketplace/other page, would be a dead end that can
 * never match anything.
 */
export const realMarketplaces: MarketplaceInfo[] = Object.values(
  marketplaces
).filter((marketplace) => marketplace.id !== "other");
