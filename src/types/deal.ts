/** Marketplaces HargaRuntuh tracks. Integrations come later — this is the shape only. */
export type Marketplace =
  | "shopee"
  | "lazada"
  | "tiktok-shop"
  | "zalora"
  | "other";

export type CategorySlug =
  | "electronics"
  | "home-living"
  | "beauty"
  | "fashion"
  | "gaming"
  | "appliances"
  | "baby-kids"
  | "automotive";

export interface MarketplaceInfo {
  id: Marketplace;
  label: string;
  /** Tailwind classes for the marketplace pill. */
  badgeClass: string;
}

export interface Category {
  slug: CategorySlug;
  name: string;
  description: string;
  /** Tailwind background tint used for placeholder imagery. */
  tintClass: string;
}
