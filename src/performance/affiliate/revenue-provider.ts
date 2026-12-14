/**
 * Future revenue/conversion data (e.g. Shopee Affiliate conversion reports) would plug in HERE. Today Cheapskit has no
 * purchase, commission or revenue data, so the only implementation reports itself unavailable and returns nothing —
 * no placeholder, estimated or zero-filled value ever leaves this module.
 */

export type RevenueAvailability = { available: false; reason: string } | { available: true };

export interface AffiliateRevenueProvider {
  readonly name: string;
  availability(): RevenueAvailability;
}

export const NO_REVENUE_DATA: AffiliateRevenueProvider = {
  name: "none",
  availability: () => ({ available: false, reason: "No conversion, commission or revenue data is received from any affiliate network. Cheapskit measures clicks only." }),
};
