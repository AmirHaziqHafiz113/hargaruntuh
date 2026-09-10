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

/**
 * The ONE deterministic source classification (cleanup task section 6):
 * MARKETPLACE (a real multi-seller platform Cheapskit is configured for —
 * Shopee, Lazada, TikTok Shop, Zalora, and any future platform added to
 * `marketplaces` above) vs. RETAILER/OFFICIAL_STORE (an ordinary retailer
 * website onboarded through the website watcher — Senheng, OnKing, ... —
 * each of which gets its OWN dynamically created `marketplaces` row with a
 * hostname-derived slug, e.g. "senheng", never one of the 4 known platform
 * slugs — see src/operations/retailers/onboard.ts).
 *
 * Never classifies from title text or any heuristic — purely a membership
 * check against this file's own fixed, configured platform list, the same
 * list every marketplace landing page (`/marketplace/[slug]`) and the
 * sitemap already use as the single source of truth for "which platforms
 * are real marketplaces." A retailer's own dynamically created slug
 * (including the literal fallback "other") is never a marketplace.
 *
 * Independent Malaysia retail-market comparison (Tavily-based benchmark
 * acquisition, src/shopee/market/*) should only ever run for a MARKETPLACE
 * listing — see that module's own SHOPEE_MARKETPLACE_SLUG gate
 * (src/shopee/analyze.ts), which already enforces exactly this for the one
 * marketplace with a live deal pipeline today. The website watcher
 * (src/deals/website-candidate.ts, verify-website-candidate.ts) never
 * imports anything under src/shopee/market or Tavily at all — see
 * src/deals/website-market-comparison-boundary.test.ts.
 */
export function isMarketplacePlatformSlug(slug: string): boolean {
  return realMarketplaces.some((marketplace) => marketplace.id === slug);
}
