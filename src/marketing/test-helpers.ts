import type { MarketingDealFacts, MarketingIntelligence, PriorPost } from "./types";

export const NOW = new Date("2026-10-14T04:00:00Z"); // 12:00 MYT, inside the posting window
const hoursAgo = (hours: number): string => new Date(NOW.getTime() - hours * 3_600_000).toISOString();

export const strongIntelligence = (overrides: Partial<MarketingIntelligence> = {}): MarketingIntelligence => ({
  computedAt: hoursAgo(1),
  referenceSource: "market_and_history",
  referencePrice: 1199,
  confidence: "HIGH",
  dealConfidence: "HIGH",
  safeForAutomatedActivation: true,
  unsafeReasons: [],
  historicalPosition: "new_90d_low",
  marketPosition: "below_market_median",
  marketMedian: 1099,
  marketRetailerCount: 2,
  marketObservationCount: 3,
  historyQuality: "meaningful",
  historyDistinctDays: 20,
  ...overrides,
});

export const makeFacts = (overrides: Partial<MarketingDealFacts> = {}): MarketingDealFacts => ({
  dealId: "deal-1",
  listingId: "listing-1",
  productId: "product-1",
  productName: "Sony WH-1000XM5 Wireless Noise Cancelling Headphones",
  brand: "Sony",
  category: "Audio",
  merchant: "Senheng",
  marketplaceName: "Senheng",
  productSlug: "sony-wh-1000xm5",
  dealStatus: "active",
  managementSource: "automated",
  startsAt: hoursAgo(24),
  expiresAt: null,
  dealCreatedAt: hoursAgo(2),
  dealScore: 82,
  currentPrice: 899,
  referencePrice: 1199,
  stock: "in_stock",
  listingLastSeenAt: hoursAgo(1),
  hasImage: true,
  hasDestination: true,
  clicks30d: null,
  intelligence: strongIntelligence(),
  ...overrides,
});

export const priorPost = (overrides: Partial<PriorPost> = {}): PriorPost => ({
  dealId: "deal-1",
  productId: "product-1",
  merchant: "Senheng",
  category: "Audio",
  platform: "x",
  status: "published",
  at: hoursAgo(12),
  priceAtPost: 899,
  scheduledAt: null,
  ...overrides,
});

export const hoursBefore = hoursAgo;
export const URL_X = "https://cheapskit.com/products/sony-wh-1000xm5?src=x&campaign=c1";
