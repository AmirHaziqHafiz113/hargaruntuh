/**
 * Read-only lookup of Cheapskit's OWN currently stored listing price for a
 * set of product URLs (task item 7B: "reliable deal-page current price
 * differs from the currently stored Cheapskit listing price"). Server-only.
 *
 * Deliberately reads `listings` directly and NOTHING else — never
 * `deals`/`price_history` (those stay entirely evaluateDeals()'s own
 * concern, downstream of the existing ingestion handoff) and never writes
 * anything. Matched by exact `product_url` equality, the SAME identity key
 * src/ingestion/adapters/web-crawl/collector.ts's own loadKnownDealProductUrls
 * already uses for this same table.
 */

import "server-only";

import { supabaseAdmin } from "@/lib/supabase-admin";

const CHUNK_SIZE = 100;

function chunk<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];

  for (let index = 0; index < items.length; index += size) {
    chunks.push(items.slice(index, index + size));
  }

  return chunks;
}

/**
 * Never throws; a lookup failure degrades to an empty map (no price known)
 * rather than blocking the watch check — the caller then simply has no
 * price-change signal for those URLs this check, not an error.
 */
export async function loadKnownListingPrices(productUrls: string[]): Promise<Map<string, number>> {
  const prices = new Map<string, number>();

  if (productUrls.length === 0) {
    return prices;
  }

  for (const batch of chunk(productUrls, CHUNK_SIZE)) {
    try {
      const { data, error } = await supabaseAdmin.from("listings").select("product_url, current_price").in("product_url", batch);

      if (error) {
        console.error("[watcher] loadKnownListingPrices failed:", error.message);
        continue;
      }

      for (const row of (data ?? []) as Array<{ product_url: string; current_price: number | string }>) {
        const price = Number(row.current_price);

        if (Number.isFinite(price)) {
          prices.set(row.product_url, price);
        }
      }
    } catch (error) {
      console.error("[watcher] loadKnownListingPrices threw:", error);
    }
  }

  return prices;
}
