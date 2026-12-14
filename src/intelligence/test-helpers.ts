import type { ObservationInput, PricePoint } from "./types";

export const NOW = new Date("2026-10-20T12:00:00.000Z");
const DAY_MS = 86_400_000;

export const daysAgo = (days: number): string => new Date(NOW.getTime() - days * DAY_MS).toISOString();

/** Points from [daysAgo, price] pairs. */
export const points = (...pairs: Array<[number, number]>): PricePoint[] => pairs.map(([days, price]) => ({ price, observedAt: daysAgo(days) }));

/** A steady daily series: price(day) for each of `days` days ending today. */
export function dailySeries(days: number, price: (daysAgo: number) => number): PricePoint[] {
  return Array.from({ length: days }, (_, i) => days - 1 - i).map((d) => ({ price: price(d), observedAt: daysAgo(d) }));
}

export function obs(hostname: string, price: number, overrides: Partial<ObservationInput> = {}): ObservationInput {
  return {
    merchantName: hostname,
    hostname,
    sourceType: "ESTABLISHED_RETAILER",
    productTitle: "Anker PowerCore 20000mAh Power Bank",
    price,
    url: `https://${hostname}/p`,
    availability: "in_stock",
    identityConfidence: "HIGH",
    variantSafety: "exact_variant",
    observedAt: daysAgo(1),
    isOfficialRrp: false,
    ...overrides,
  };
}
