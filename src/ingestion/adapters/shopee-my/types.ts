/**
 * Shopee Malaysia domain model — Phase 1 (contract + normalization only, no
 * live acquisition — see the sibling module docs and the task this shipped
 * under).
 *
 * Three deliberately separate layers, so the generic ingestion engine
 * (src/ingestion/) never becomes Shopee-specific:
 *
 *   A. Shopee source/API/feed response — whatever raw shape a real Shopee
 *      data-acquisition method actually returns. Unknown today (no provider
 *      is implemented yet) and entirely owned by a future
 *      ShopeeCatalogProvider implementation — never modeled here.
 *   B. Shopee-specific normalization — ShopeeCatalogItem below. A
 *      provider-neutral, Shopee-specific record: whatever the eventual
 *      provider is (an official Shopee capability, Shopee Affiliate
 *      tooling/feed, an approved third-party provider, ...), it is this
 *      provider's job to translate its own raw layer-A shape into this
 *      common shape. Fields are optional wherever Shopee itself may not
 *      always supply them — see the field-by-field notes below.
 *   C. Cheapskit generic ingestion record — NormalizedListing
 *      (src/ingestion/types.ts). mapShopeeItemToListing() (normalize.ts)
 *      does the B -> C translation; nothing in src/ingestion/ knows Shopee
 *      exists.
 */

/** One Shopee product/item, in Cheapskit's provider-neutral Shopee shape. */
export interface ShopeeCatalogItem {
  /** Shopee's item id. Stable per product, per shop — the core external identity. */
  itemId: string;
  /** Shopee's shop id — the seller. The other half of the external identity. */
  shopId: string;
  /** Shopee's model/variant id, when this item has variants. Absent for single-variant items — never guessed. */
  modelId?: string;

  title: string;
  /** The shop's display name. */
  shopName: string;

  /**
   * Shopee's own canonical product-page URL, when the provider already has
   * one. When absent, normalize.ts constructs Shopee's standard URL pattern
   * from shopId/itemId/title instead — see url.ts.
   */
  productUrl?: string;
  imageUrl?: string;
  /** Shopee Affiliate (or another approved program's) tracked link, when one already exists for this item. Never generated here — see the task's own "do not build an affiliate-link generator yet" scope note. */
  affiliateUrl?: string;

  /** Shopee's own category label/id, in whatever form the provider returns it. Best-effort mapped to a Cheapskit categorySlug — see category-map.ts. Unmapped values are dropped, never guessed. */
  category?: string;

  /**
   * MYR amount, in whatever shape the provider handed back: a clean
   * `number`, a numeric string, or a string like `"RM 1,299.00"`. Typed
   * `unknown` deliberately — Shopee's own API history is inconsistent about
   * units and representation, and this is exactly the kind of messiness a
   * real provider may not fully normalize. Parsed defensively by price.ts;
   * never assume this is already a finite number.
   */
  currentPrice: unknown;
  /** Same messiness as currentPrice. Absent when Shopee reports no "was" price for this item. */
  originalPrice?: unknown;

  /** 0–5. Absent when the item has no ratings yet. */
  rating?: number;
  reviewCount?: number;
  /**
   * Shopee's own "units sold" counter — conceptually distinct from
   * reviewCount and NOT the same field. Kept here as Shopee-domain metadata
   * only: Cheapskit's generic NormalizedListing has no "sold count" column
   * today, so this does not currently flow any further than this type — see
   * normalize.ts's module doc for why that gap is deliberate, not an
   * oversight.
   */
  soldCount?: number;

  /** Shopee's own free-text/enum stock signal (e.g. "in_stock", "out_of_stock", "0 left"). Passed through as-is; the generic engine treats stockStatus as opaque display text. */
  stockStatus?: string;

  /**
   * ISO 8601 — when the PROVIDER observed/fetched this item. Diagnostic
   * provider metadata only. The generic ingestion engine stamps its own
   * first_seen_at/last_seen_at at persist time (src/ingestion/repository.ts)
   * and does not read this field.
   */
  sourceTimestamp?: string;
}

/** The minimum needed to ask a provider for one specific Shopee product. */
export interface ShopeeProductRef {
  itemId: string;
  shopId: string;
}

/**
 * Parameters for discovering candidate products. Every field is optional and
 * provider-defined in practice — not every acquisition method supports every
 * kind of query (e.g. a fixed affiliate feed may ignore `keyword` entirely
 * and just return its whole current catalog).
 */
export interface ShopeeDiscoverQuery {
  /** Free-text search, when the provider supports it. */
  keyword?: string;
  /** Shopee category id/slug, when the provider supports category browsing. */
  categoryId?: string;
  /** Restrict discovery to one shop. */
  shopId?: string;
  /** Provider-defined page cursor/offset. Opaque to the adapter — never constructed or parsed here. */
  cursor?: string;
  /** Max items to discover in one call. Provider-enforced; the adapter does not paginate on its own. */
  limit?: number;
}

/**
 * The data-acquisition abstraction the Shopee MY adapter depends on, instead
 * of any specific HTTP endpoint. Cheapskit has NOT decided whether real
 * Shopee data will come from an official Shopee capability, Shopee Affiliate
 * tooling/feed, an approved third-party provider, or another compliant
 * acquisition method — see the task this shipped under. Depending on this
 * interface (rather than fetch() calls sprinkled through the adapter) means
 * that decision can be made later, and a provider swapped out later, without
 * rewriting src/ingestion/ or this adapter's normalization logic.
 *
 * No implementation of this interface exists yet in this codebase, and none
 * should be added as an unofficial scraper — see createShopeeMyAdapterFromEnv
 * in adapter.ts, which refuses to run until a real, approved implementation
 * is wired up.
 */
export interface ShopeeCatalogProvider {
  /** Human-readable provider name for diagnostics/logs only — never used as an identity or a credential. */
  readonly providerName: string;

  /**
   * Finds candidate product references (e.g. by keyword, category, or shop)
   * without necessarily returning full item detail. Some providers may only
   * offer this and require a follow-up fetchProducts() call; a fixed-feed
   * provider might implement this as "return every ref in the feed".
   */
  discoverProducts(query: ShopeeDiscoverQuery): Promise<ShopeeProductRef[]>;

  /** Fetches full catalog items for a known batch of product references. */
  fetchProducts(refs: ShopeeProductRef[]): Promise<ShopeeCatalogItem[]>;

  /** Fetches one product by its identity. A convenience over fetchProducts() for a single item — e.g. a future manual "check one Shopee link" admin tool. Null when the product cannot be found. */
  fetchProduct(ref: ShopeeProductRef): Promise<ShopeeCatalogItem | null>;
}
