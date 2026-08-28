/**
 * Single-product lookup operation. Backs
 * ShopeeAffiliateOpenApiProvider.fetchProduct() (../provider.ts). Same
 * PROVISIONAL status as product-offer-query.ts — see that module's own doc
 * for what "provisional" means here and why.
 */

import type { GraphQlClientResult, GraphQlEndpointConfig, GraphQlRequestHeaders } from "../graphql-client";
import { executeGraphQlRequest } from "../graphql-client";
import type { ProductOfferQueryResponseNode } from "./product-offer-query";

/** Mirrors ShopeeProductRef (../../../types.ts) — our own domain input, not a Shopee schema claim. */
export interface ProductLookupInput {
  itemId: string;
  shopId: string;
}

/**
 * PROVISIONAL — reuses the same node shape as the offer-query response
 * (product-offer-query.ts) since a single-item lookup plausibly returns
 * the same fields; this is an assumption, not a confirmed fact, and may
 * need its own distinct shape once Shopee's real schema is known.
 */
export type ProductLookupResponseNode = ProductOfferQueryResponseNode;

/** PROVISIONAL — operation name and field selection are placeholders; see this module's own doc. */
const PRODUCT_LOOKUP_DOCUMENT = `
  query ProductLookup($input: ProductLookupInput!) {
    productLookup(input: $input) {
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
  }
`;

interface ProductLookupEnvelope {
  productLookup: ProductLookupResponseNode | null;
}

function isValidNode(node: ProductLookupResponseNode | null): node is ProductLookupResponseNode {
  return (
    node !== null &&
    typeof node === "object" &&
    typeof node.itemId === "string" &&
    typeof node.shopId === "string" &&
    typeof node.productName === "string" &&
    typeof node.shopName === "string"
  );
}

/**
 * Looks up one product by itemId/shopId. Returns `data: null` (not an
 * error) when Shopee genuinely has no such product — the same
 * "not found is not a failure" convention ShopeeCatalogProvider.fetchProduct
 * itself already documents (../../../types.ts). A malformed/incomplete
 * node, in contrast, IS reported as an error — that is Shopee returning
 * something that doesn't even match the expected shape, not a clean "no
 * such product".
 */
export async function lookupProduct(
  config: GraphQlEndpointConfig,
  headers: GraphQlRequestHeaders | ((serializedBody: string) => GraphQlRequestHeaders),
  input: ProductLookupInput
): Promise<GraphQlClientResult<ProductLookupResponseNode | null>> {
  const buildHeaders = typeof headers === "function" ? headers : () => headers;

  const result = await executeGraphQlRequest<ProductLookupEnvelope>(
    config,
    { query: PRODUCT_LOOKUP_DOCUMENT, variables: { input }, operationName: "ProductLookup" },
    buildHeaders
  );

  if (!result.ok) {
    return result;
  }

  const node = result.data.productLookup;

  if (node === null) {
    return { ok: true, data: null };
  }

  if (!isValidNode(node)) {
    return {
      ok: false,
      error: { kind: "invalid_response", message: "productLookup response is missing required fields", retryable: false },
    };
  }

  return { ok: true, data: node };
}
