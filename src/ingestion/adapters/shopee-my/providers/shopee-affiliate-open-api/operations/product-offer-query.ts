/**
 * Product offer discovery/query operation — the Shopee Affiliate operations
 * layer sitting between graphql-client.ts (generic transport) and
 * mapping.ts (-> ShopeeCatalogItem). Backs
 * ShopeeAffiliateOpenApiProvider.discoverProducts() (../provider.ts).
 *
 * EVERYTHING in this file below the input type — the GraphQL document
 * string, the response field names, even the operation name
 * "productOfferQuery" itself — is PROVISIONAL. Cheapskit has no Shopee
 * Affiliate Open API access yet (waiting on approval — see the task this
 * shipped under), so none of it is confirmed against Shopee's real Malaysia
 * schema. It exists so the transport/mapping/provider pipeline can be
 * built and tested end-to-end now (see ../fixtures/, clearly marked
 * synthetic), with exactly this file being what gets corrected once
 * Shopee's real documentation is available — no other layer should need to
 * change.
 */

import type { GraphQlClientResult, GraphQlEndpointConfig, GraphQlRequestHeaders } from "../graphql-client";
import { executeGraphQlRequest } from "../graphql-client";

/**
 * Cheapskit's own request shape — these fields are OUR domain's discovery
 * parameters (mirrors ShopeeDiscoverQuery, ../../../types.ts), not a claim
 * about Shopee's actual GraphQL input type name or field names.
 */
export interface ProductOfferQueryInput {
  keyword?: string;
  categoryId?: string;
  shopId?: string;
  cursor?: string;
  limit?: number;
}

/**
 * PROVISIONAL response node shape — a reasonable placeholder for what a
 * product-offer item plausibly looks like, NOT a confirmed Shopee schema.
 * Every field here must be re-verified once real API access exists.
 */
export interface ProductOfferQueryResponseNode {
  itemId: string;
  shopId: string;
  productName: string;
  shopName: string;
  /** Shopee's own APIs are historically inconsistent about numeric-vs-string price representation — kept loose here for the same reason ShopeeCatalogItem.currentPrice is `unknown` (../../../types.ts). */
  price: unknown;
  priceBeforeDiscount?: unknown;
  imageUrl?: string;
  /** A tracked/affiliate link, if the offer query itself already returns one — see affiliate-link.ts for the separate on-demand short-link operation when it doesn't. */
  offerLink?: string;
  productCatId?: string;
  ratingStar?: unknown;
  reviewCount?: unknown;
}

export interface ProductOfferQueryPageInfo {
  hasNextPage: boolean;
  nextCursor: string | null;
}

export interface ProductOfferQueryResponse {
  nodes: ProductOfferQueryResponseNode[];
  pageInfo: ProductOfferQueryPageInfo;
}

/** PROVISIONAL — operation name and field selection are placeholders pending Shopee's confirmed schema; see this module's own doc. */
const PRODUCT_OFFER_QUERY_DOCUMENT = `
  query ProductOfferQuery($input: ProductOfferQueryInput) {
    productOfferQuery(input: $input) {
      nodes {
        itemId
        shopId
        productName
        shopName
        price
        priceBeforeDiscount
        imageUrl
        offerLink
        productCatId
        ratingStar
        reviewCount
      }
      pageInfo {
        hasNextPage
        nextCursor
      }
    }
  }
`;

interface ProductOfferQueryEnvelope {
  productOfferQuery: ProductOfferQueryResponse | null;
}

function isValidResponse(payload: ProductOfferQueryResponse | null): payload is ProductOfferQueryResponse {
  return payload !== null && typeof payload === "object" && Array.isArray(payload.nodes) && typeof payload.pageInfo === "object";
}

/**
 * Runs the product-offer discovery query. Never throws — a transport
 * failure, a GraphQL-level error, or a response that doesn't match even
 * this provisional shape all come back as a typed `ok: false` result, the
 * same GraphQlClientResult contract executeGraphQlRequest itself uses.
 */
export async function queryProductOffers(
  config: GraphQlEndpointConfig,
  headers: GraphQlRequestHeaders | ((serializedBody: string) => GraphQlRequestHeaders),
  input: ProductOfferQueryInput
): Promise<GraphQlClientResult<ProductOfferQueryResponse>> {
  const buildHeaders = typeof headers === "function" ? headers : () => headers;

  const result = await executeGraphQlRequest<ProductOfferQueryEnvelope>(
    config,
    { query: PRODUCT_OFFER_QUERY_DOCUMENT, variables: { input }, operationName: "ProductOfferQuery" },
    buildHeaders
  );

  if (!result.ok) {
    return result;
  }

  const payload = result.data.productOfferQuery;

  if (!isValidResponse(payload)) {
    return {
      ok: false,
      error: { kind: "invalid_response", message: "productOfferQuery response missing `nodes`/`pageInfo`", retryable: false },
    };
  }

  return { ok: true, data: payload };
}
