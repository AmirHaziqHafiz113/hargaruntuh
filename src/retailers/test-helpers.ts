import type { RetailerListingView } from "./pricing/types";

export const NOW = new Date("2026-10-25T06:00:00.000Z");
const HOUR = 3_600_000;
export const hoursAgo = (hours: number): string => new Date(NOW.getTime() - hours * HOUR).toISOString();

export const SHARP = "Sharp J-Tech Inverter Plasmacluster Air Conditioner 2.0HP AHXP18YMD";

export function view(overrides: Partial<RetailerListingView> & { listingId: string }): RetailerListingView {
  return {
    productId: "prod-1",
    retailerId: "senheng",
    retailerName: "Senheng",
    merchantKey: "senheng",
    kind: "direct",
    title: SHARP,
    brand: "Sharp",
    currentPrice: 1000,
    sellerOriginalPrice: null,
    stock: "in_stock",
    lastSeenAt: hoursAgo(2),
    isActive: true,
    affiliateUrlPresent: false,
    url: `https://example.test/${overrides.listingId}`,
    evidenceEligible: true,
    ...overrides,
  };
}

/** Three independent direct retailers + a marketplace, all the same Sharp aircond. */
export function sharpListings(): RetailerListingView[] {
  return [
    view({ listingId: "sen", retailerId: "senheng", retailerName: "Senheng", currentPrice: 1099 }),
    view({ listingId: "hn", retailerId: "harvey-norman", retailerName: "Harvey Norman Malaysia", merchantKey: "harvey norman", currentPrice: 1199, title: "SHARP 2.0HP J-Tech Inverter Air Conditioner AHXP18YMD" }),
    view({ listingId: "courts", retailerId: "courts", retailerName: "COURTS Malaysia", merchantKey: "courts", currentPrice: 1149, title: "Sharp AHXP18YMD 2.0HP Inverter Aircond" }),
    view({ listingId: "shopee", retailerId: "shopee-my", retailerName: "Shopee Malaysia", merchantKey: "shopee", kind: "marketplace", currentPrice: 899, evidenceEligible: false, affiliateUrlPresent: true }),
  ];
}
