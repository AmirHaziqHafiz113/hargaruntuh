/**
 * Deterministic, presentation-only labels derived from data that already
 * exists elsewhere — never a new claim. No database, no clock.
 */

import type { Dictionary } from "@/i18n/get-dictionary";
import { DEFAULT_VARIANT_ID } from "@/ingestion/types";
import type { PriceAnalytics } from "@/pricing/types";

export type PriceIntelligenceTone = "new-low" | "returning-low" | "above-low";

export interface PriceIntelligenceLabel {
  tone: PriceIntelligenceTone;
  text: string;
}

/**
 * Localized copy for the product page's price-intelligence badge, derived
 * entirely from `calculatePriceAnalytics`'s own flags. This only chooses
 * WORDING for a fact analytics already established — it never claims
 * anything analytics itself doesn't (e.g. never "lowest ever in Malaysia",
 * only what Cheapskit has actually recorded).
 */
export function getPriceIntelligenceLabel(
  analytics: Pick<PriceAnalytics, "isAllTimeLow" | "hasPreviouslyReachedCurrentPrice">,
  dictionary: Dictionary
): PriceIntelligenceLabel {
  if (analytics.isAllTimeLow && !analytics.hasPreviouslyReachedCurrentPrice) {
    return { tone: "new-low", text: dictionary.productDetail.priceLabelNewLow };
  }

  if (analytics.isAllTimeLow && analytics.hasPreviouslyReachedCurrentPrice) {
    return { tone: "returning-low", text: dictionary.productDetail.priceLabelReturningLow };
  }

  return { tone: "above-low", text: dictionary.productDetail.priceLabelAboveLow };
}

/**
 * A simple, presentable variant label, or null when the marketplace has no
 * real variant concept (`externalVariantId === "default"`, per
 * src/ingestion/types.ts) — never shown as ugly raw customer-facing text.
 */
export function formatVariantLabel(externalVariantId: string): string | null {
  if (externalVariantId === DEFAULT_VARIANT_ID) {
    return null;
  }

  const trimmed = externalVariantId.trim();

  if (trimmed.length === 0) {
    return null;
  }

  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
}
