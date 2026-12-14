/**
 * Shopee is already fully served by the existing ingestion adapter (Apify discovery, verification pipeline, manual
 * extension). This bridge only exposes it through the generic contract: it declares capabilities and reuses the adapter's
 * own normaliser — it does NOT start a second Shopee pipeline, and it has no discover/fetchProduct (those run in the
 * existing scheduled acquisition, with its own budget).
 */

import type { NormalizedListing } from "@/ingestion/types";

import type { RetailerDefinition } from "../types";
import { capabilitySet, type RetailerProvider } from "./contract";

export function createShopeeBridgeProvider(def: RetailerDefinition): RetailerProvider {
  return {
    retailerId: def.id,
    capabilities: capabilitySet(def),
    async normalize(raw: unknown): Promise<NormalizedListing> {
      const { mapShopeeItemToListing } = await import("@/ingestion/adapters/shopee-my/normalize");

      return mapShopeeItemToListing(raw as Parameters<typeof mapShopeeItemToListing>[0]);
    },
  };
}
