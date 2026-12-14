import type { MarketingAngle, VerifiedEconomics } from "../types";

export interface CopyInput {
  dealId: string;
  title: string;
  brand: string | null;
  merchant: string;
  currentPrice: number;
  economics: VerifiedEconomics;
  angle: MarketingAngle;
  destinationUrl: string;
}

export const rm = (value: number): string => `RM${Number.isInteger(value) ? value.toLocaleString("en-MY") : value.toLocaleString("en-MY", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Deterministic variant 0..2 from stable ids — same deal+platform always picks the same wording, different deals rotate. */
export function pickVariant(seed: string, count = 3): number {
  let hash = 0;

  for (let i = 0; i < seed.length; i += 1) hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;

  return hash % count;
}

export function fitTitle(title: string, max: number): string {
  const clean = title.replace(/\s+/g, " ").trim();

  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
}

/** Evidence-backed opening hook. Only wording the claim validator accepts for the angle's supporting evidence. */
export function hookFor(input: CopyInput, variant: number, platform: "x" | "threads"): string {
  const e = input.economics;
  const pick = (options: string[]): string => options[variant % options.length];

  switch (input.angle) {
    case "HISTORICAL_LOW":
      return e.historicalLow === "all_time_observed"
        ? pick(["Lowest price we've tracked", "New low in our price history", "Lowest we've seen it on Cheapskit"])
        : pick(["Lowest price in the last 90 days", "A 90-day low", "Cheapest in the last 90 days"]);
    case "BELOW_MARKET":
      return pick(["Priced below other Malaysian retailers", "Below what other retailers charge", "Under the typical price elsewhere"]);
    case "BIG_RM_SAVING":
      return pick([`Save ${rm(e.savingRm ?? 0)}`, `${rm(e.savingRm ?? 0)} off`, `Big saving: ${rm(e.savingRm ?? 0)} off`]);
    case "BIG_PERCENT_DISCOUNT":
      return pick([`${e.savingPct}% off`, `${e.savingPct}% below the usual price`, `Down ${e.savingPct}%`]);
    case "PREMIUM_DEAL":
      return pick([`Premium pick, ${rm(e.savingRm ?? 0)} off`, `${rm(e.savingRm ?? 0)} off a premium buy`, `Worth a look: ${rm(e.savingRm ?? 0)} off`]);
    case "PRICE_DROP":
      return pick(["Price drop", "Price just dropped", platform === "x" ? "Price drop alert" : "A price drop worth a look"]);
    case "POPULAR_PRODUCT":
      return pick(["Popular with Cheapskit readers", "A reader favourite right now", "Popular pick, now cheaper"]);
    case "LIMITED_STOCK":
      return pick(["Low stock reported", "Stock reported as low", "Limited stock noted"]);
    case "VALUE_PICK":
      return pick(["Worth a look", "Good value", "A solid deal"]);
  }
}

/** The supporting price line, from verified numbers only. */
export function priceLine(input: CopyInput, compact: boolean): string {
  const e = input.economics;
  const now = rm(input.currentPrice);

  if (input.angle === "BELOW_MARKET" && e.marketMedian !== null) {
    return compact ? `${now} (typically ${rm(e.marketMedian)} elsewhere)` : `${now} now. Other Malaysian retailers typically charge ${rm(e.marketMedian)}.`;
  }

  if (e.reference !== null && e.savingRm !== null && e.savingPct !== null) {
    return compact ? `${now} vs ${rm(e.reference)} usual (${e.savingPct}% off)` : `${now} now, against a usual ${rm(e.reference)}. That is ${rm(e.savingRm)} (${e.savingPct}%) less.`;
  }

  return `${now} now`;
}
