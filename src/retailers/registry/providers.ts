/**
 * Lazy provider resolution. Provider code is NEVER imported statically: each provider module is loaded with a dynamic
 * import() only when its retailer is actually used, so an ordinary scheduled tick (or a page that merely lists the
 * registry) pays nothing for providers it does not run.
 */

import type { RetailerProvider } from "../provider/contract";
import type { RetailerDefinition } from "../types";

export async function loadRetailerProvider(def: RetailerDefinition): Promise<RetailerProvider | null> {
  switch (def.providerId) {
    case "html-fetch":
      return (await import("../provider/html-fetch")).createHtmlFetchProvider(def);
    case "shopee-bridge":
      return (await import("../provider/shopee-bridge")).createShopeeBridgeProvider(def);
    case "manual":
      return null; // manual retailers have no automated provider: capture/import goes through the existing admin paths
  }
}
