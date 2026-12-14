/**
 * ApifyShopeeProvider — a ShopeeCatalogProvider backed by one Apify actor
 * run. Plugs into the EXISTING createShopeeMyAdapter() (../../adapter.ts), so
 * everything after load() — validation, merchant/product/listing
 * persistence, price_history, import_runs, deal evaluation — is the
 * unchanged shared pipeline.
 *
 * An Apify run already returns full product rows, so discoverProducts() does
 * the single network call, maps and pre-filters in memory, and caches the
 * survivors; fetchProducts()/fetchProduct() are lookups against that cache
 * and never touch the network. Rows that fail mapping or the pre-filter are
 * dropped here and therefore never reach persistence, Tavily, or DeepSeek.
 */

import type { ShopeeCatalogItem, ShopeeCatalogProvider, ShopeeDiscoverQuery, ShopeeProductRef } from "../../types";
import type { FetchLike } from "./client";
import type { ApifyShopeeConfig } from "./configuration";
import { runBudgetedApifyRequest, type GuardedApifyDeps } from "./guarded-request";
import { mapApifyRowToShopeeCatalogItem } from "./mapping";
import { evaluateApifyCandidatePreFilter } from "./prefilter";

export interface ApifyShopeeProviderOptions {
  fetchImpl?: FetchLike;
  timeoutMs?: number;
  /** Budget/usage-ledger dependencies (tests inject fakes; production uses the real service_usage_events helpers). */
  budget?: Omit<GuardedApifyDeps, "fetchImpl" | "timeoutMs">;
}

function cacheKey(ref: ShopeeProductRef): string {
  return `${ref.shopId}:${ref.itemId}`;
}

export class ApifyShopeeProvider implements ShopeeCatalogProvider {
  readonly providerName = "apify";

  private readonly cache = new Map<string, ShopeeCatalogItem>();

  constructor(
    private readonly config: ApifyShopeeConfig,
    private readonly options: ApifyShopeeProviderOptions = {}
  ) {}

  async discoverProducts(query: ShopeeDiscoverQuery): Promise<ShopeeProductRef[]> {
    const keyword = query.keyword?.trim() || this.config.keyword;

    if (!keyword) {
      throw new Error("Apify Shopee provider needs a search keyword (set APIFY_SEARCH_KEYWORD)");
    }

    const limit = Math.min(Math.max(query.limit ?? this.config.maxProducts, 1), this.config.maxProducts);

    // The only paid request: guarded by the monthly budget and recorded in service_usage_events.
    const rows = await runBudgetedApifyRequest(
      this.config,
      { country: "my", mode: "keyword", keyword, maxProducts: limit, fetchDetail: this.config.fetchDetail },
      { ...this.options.budget, fetchImpl: this.options.fetchImpl, timeoutMs: this.options.timeoutMs }
    );

    this.cache.clear();

    const refs: ShopeeProductRef[] = [];
    let unmappable = 0;
    let filtered = 0;

    // Slice defensively: the actor input asks for `limit`, but never trust the remote to honour it.
    for (const row of rows.slice(0, limit)) {
      const mapped = mapApifyRowToShopeeCatalogItem(row);

      if (!mapped.ok) {
        unmappable += 1;
        continue;
      }

      if (!evaluateApifyCandidatePreFilter(mapped.item).pass) {
        filtered += 1;
        continue;
      }

      const ref = { itemId: mapped.item.itemId, shopId: mapped.item.shopId };
      const key = cacheKey(ref);

      if (!this.cache.has(key)) {
        this.cache.set(key, mapped.item);
        refs.push(ref);
      }
    }

    // Counts only — never the token, request, or row contents.
    console.log(
      `[shopee-apify] rows=${rows.length} unmappable=${unmappable} prefilterRejected=${filtered} candidates=${refs.length}`
    );

    return refs;
  }

  async fetchProducts(refs: ShopeeProductRef[]): Promise<ShopeeCatalogItem[]> {
    const items: ShopeeCatalogItem[] = [];

    for (const ref of refs) {
      const item = this.cache.get(cacheKey(ref));

      if (item) {
        items.push(item);
      }
    }

    return items;
  }

  async fetchProduct(ref: ShopeeProductRef): Promise<ShopeeCatalogItem | null> {
    return this.cache.get(cacheKey(ref)) ?? null;
  }
}
