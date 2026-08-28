/**
 * ShopeeAffiliateOpenApiProvider — a real ShopeeCatalogProvider
 * (../../types.ts) implementation over the Shopee Affiliate Open API
 * (Malaysia). This is the top of this directory's stack: GraphQL transport
 * (graphql-client.ts) -> authentication/signing (auth.ts) -> Shopee
 * Affiliate operations (operations/*.ts) -> response mapping (mapping.ts)
 * -> ShopeeCatalogItem (this file) -> the EXISTING Cheapskit normalizer
 * (../../normalize.ts, untouched by this task).
 *
 * Constructing this class makes NO network call by itself — only actually
 * calling discoverProducts/fetchProducts/fetchProduct does, and even then
 * every request is refused before it leaves the process unless a real,
 * confirmed AffiliateSigningStrategy is supplied (the default,
 * createUnverifiedSigningStrategy from auth.ts, always throws — see that
 * module's own doc). No live endpoint is hardcoded anywhere in this file;
 * the endpoint always arrives via configuration.ts's
 * loadShopeeAffiliateOpenApiConfig(), which reads
 * SHOPEE_AFFILIATE_API_ENDPOINT.
 */

import "server-only";

import type { ShopeeCatalogItem, ShopeeCatalogProvider, ShopeeDiscoverQuery, ShopeeProductRef } from "../../types";
import {
  createUnverifiedSigningStrategy,
  toBuildGraphQlHeaders,
  type AffiliateSigningStrategy,
  type ShopeeAffiliateCredentials,
} from "./auth";
import { loadShopeeAffiliateOpenApiConfig, type ShopeeAffiliateOpenApiConfig } from "./configuration";
import type { BuildGraphQlHeaders, GraphQlClientError, GraphQlEndpointConfig } from "./graphql-client";
import { mapProductNodeToShopeeCatalogItem } from "./mapping";
import { lookupProduct } from "./operations/product-lookup";
import { queryProductOffers } from "./operations/product-offer-query";

/**
 * Wraps a classified GraphQlClientError as a throwable Error — the ONLY
 * way a transport/operation failure crosses the ShopeeCatalogProvider
 * boundary. Matches the generic ingestion engine's own contract: a
 * provider's discoverProducts/fetchProducts feed directly into
 * IngestionAdapter.load() (via createShopeeMyAdapter, ../../adapter.ts),
 * and load() throwing fails the whole run with a safe, typed
 * "load_failed" result (src/ingestion/ingest.ts) — never a raw/opaque
 * exception, and never a credential leaking into it, since
 * GraphQlClientError itself never carries one (see graphql-client.ts's own
 * doc).
 */
export class ShopeeAffiliateOpenApiError extends Error {
  readonly detail: GraphQlClientError;

  constructor(detail: GraphQlClientError) {
    super(`Shopee Affiliate Open API request failed (${detail.kind}): ${detail.message}`);
    this.name = "ShopeeAffiliateOpenApiError";
    this.detail = detail;
  }
}

export interface ShopeeAffiliateOpenApiProviderOptions {
  config: ShopeeAffiliateOpenApiConfig;
  signingStrategy: AffiliateSigningStrategy;
  /** Injectable for tests — defaults to the real wall clock (see auth.ts's toBuildGraphQlHeaders). */
  now?: () => number;
}

export class ShopeeAffiliateOpenApiProvider implements ShopeeCatalogProvider {
  readonly providerName = "shopee-affiliate-open-api";

  private readonly endpointConfig: GraphQlEndpointConfig;
  private readonly buildHeaders: BuildGraphQlHeaders;

  constructor(options: ShopeeAffiliateOpenApiProviderOptions) {
    this.endpointConfig = { endpoint: options.config.endpoint };

    const credentials: ShopeeAffiliateCredentials = { appId: options.config.appId, secret: options.config.secret };

    this.buildHeaders = toBuildGraphQlHeaders(options.signingStrategy, credentials, options.now);
  }

  /**
   * Single page only. Shopee's real pagination behavior for this operation
   * is unconfirmed, so this deliberately does not loop calling
   * queryProductOffers to "follow" pageInfo.hasNextPage on its own — a
   * caller that wants more results passes `query.cursor` itself, the same
   * "adapter does not paginate on its own" convention ShopeeDiscoverQuery's
   * own doc already documents (../../types.ts).
   */
  async discoverProducts(query: ShopeeDiscoverQuery): Promise<ShopeeProductRef[]> {
    const result = await queryProductOffers(this.endpointConfig, this.buildHeaders, {
      keyword: query.keyword,
      categoryId: query.categoryId,
      shopId: query.shopId,
      cursor: query.cursor,
      limit: query.limit,
    });

    if (!result.ok) {
      throw new ShopeeAffiliateOpenApiError(result.error);
    }

    return result.data.nodes.map((node) => ({ itemId: node.itemId, shopId: node.shopId }));
  }

  /**
   * One lookupProduct() call per ref, sequentially. Shopee's Affiliate
   * Open API is not confirmed to offer a genuine multi-item batch query —
   * the task's own operation list names "product lookup" only, singular —
   * so this does not invent a batch operation. Fails fast: the first
   * failing ref throws and aborts the whole call, matching the "load
   * failure fails the whole run" semantics the generic ingestion engine
   * already applies at the adapter.load() boundary (src/ingestion/ingest.ts).
   * Catch-and-skip partial-batch resilience is a reasonable future
   * refinement once real API behavior (actual per-call limits, real
   * partial-failure semantics) is understood — not something to guess now.
   * A ref Shopee genuinely has no product for is skipped, not an error —
   * see fetchProduct's own doc.
   */
  async fetchProducts(refs: ShopeeProductRef[]): Promise<ShopeeCatalogItem[]> {
    const items: ShopeeCatalogItem[] = [];

    for (const ref of refs) {
      const item = await this.fetchProduct(ref);

      if (item !== null) {
        items.push(item);
      }
    }

    return items;
  }

  /** Null when Shopee genuinely has no such product — matches ShopeeCatalogProvider.fetchProduct's own documented contract (../../types.ts). */
  async fetchProduct(ref: ShopeeProductRef): Promise<ShopeeCatalogItem | null> {
    const result = await lookupProduct(this.endpointConfig, this.buildHeaders, ref);

    if (!result.ok) {
      throw new ShopeeAffiliateOpenApiError(result.error);
    }

    return result.data === null ? null : mapProductNodeToShopeeCatalogItem(result.data);
  }
}

/**
 * The registry-ready factory — mirrors createShopeeMyAdapterFromEnv's own
 * pattern (../../adapter.ts) exactly: refuses to construct a provider at
 * all until configuration.ts's loadShopeeAffiliateOpenApiConfig() confirms
 * every required env var is present (throwing a clear, credential-free
 * message otherwise), and even then defaults `signingStrategy` to
 * createUnverifiedSigningStrategy() (auth.ts), which itself refuses to
 * sign any request. "Provider must remain unavailable until all required
 * configuration exists" holds at both levels: missing config -> cannot
 * even construct one; present config but unverified signing -> constructs,
 * but the first real request still throws.
 *
 * NOT wired into src/ingestion/registry.ts by this task — see this
 * module's own report for why that final step is intentionally left for
 * later, once real credentials AND a confirmed signing/response schema
 * both exist.
 */
export function createShopeeAffiliateOpenApiProviderFromEnv(
  env: Parameters<typeof loadShopeeAffiliateOpenApiConfig>[0] = process.env
): ShopeeAffiliateOpenApiProvider {
  const config = loadShopeeAffiliateOpenApiConfig(env);

  return new ShopeeAffiliateOpenApiProvider({ config, signingStrategy: createUnverifiedSigningStrategy() });
}
