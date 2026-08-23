/** Marketplaces HargaRuntuh tracks. Integrations come later — this is the shape only. */
export type Marketplace =
  | "shopee"
  | "lazada"
  | "tiktok-shop"
  | "zalora"
  | "other";

export type DealStatus = "active" | "expiring-soon" | "sold-out" | "expired";

export type CategorySlug =
  | "electronics"
  | "home-living"
  | "beauty"
  | "fashion"
  | "gaming"
  | "appliances"
  | "baby-kids"
  | "automotive";

export interface Deal {
  id: string;
  /** URL-safe identifier, used later for /deals/[slug]. */
  slug: string;
  title: string;
  /** Product image. Null until a real image pipeline exists. */
  imageUrl: string | null;
  currentPrice: number;
  originalPrice: number;
  currency: "MYR";
  marketplace: Marketplace;
  /** Seller/store name inside the marketplace. */
  merchant: string;
  category: CategorySlug;
  status: DealStatus;
  /** Affiliate or deal destination. Plain marketplace URL for now. */
  url: string;
  /** ISO 8601 timestamp of when the deal was picked up. */
  postedAt: string;
  /** Set once a human or a checker has confirmed the price drop is real. */
  verified: boolean;
}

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
  /** Mock counter for the UI until real data exists. */
  dealCount: number;
  /** Tailwind background tint used for placeholder imagery. */
  tintClass: string;
}
