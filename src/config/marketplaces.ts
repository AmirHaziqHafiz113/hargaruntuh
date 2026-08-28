import type { Marketplace, MarketplaceInfo } from "@/types";

/**
 * Display metadata only. No marketplace integration exists yet.
 *
 * `badgeClass` is a literal Tailwind palette triplet (bg/text/ring), not one
 * of this project's semantic `--color-*` tokens — same reasoning as
 * categories.ts's own `tintClass` doc. Tuned for the public site's dark
 * theme; no admin consumer reads `badgeClass` (confirmed — only public
 * cards/pages do), so this is safe to retune directly. Shopee's hue is kept
 * muted/desaturated rather than a vivid orange specifically so a
 * marketplace badge is never confusable with the brand-orange CTA.
 */
export const marketplaces: Record<Marketplace, MarketplaceInfo> = {
  shopee: {
    id: "shopee",
    label: "Shopee",
    badgeClass: "bg-orange-950/40 text-orange-300 ring-orange-800/60",
  },
  lazada: {
    id: "lazada",
    label: "Lazada",
    badgeClass: "bg-indigo-950/40 text-indigo-300 ring-indigo-800/60",
  },
  "tiktok-shop": {
    id: "tiktok-shop",
    label: "TikTok Shop",
    badgeClass: "bg-slate-800/50 text-slate-300 ring-slate-600/60",
  },
  zalora: {
    id: "zalora",
    label: "Zalora",
    badgeClass: "bg-teal-950/40 text-teal-300 ring-teal-800/60",
  },
  other: {
    id: "other",
    label: "Kedai Online",
    badgeClass: "bg-stone-800/50 text-stone-300 ring-stone-600/60",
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
