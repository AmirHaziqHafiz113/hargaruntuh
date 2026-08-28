/**
 * Affiliate short-link generation operation — Shopee Affiliate Open API's
 * (provisional) dedicated operation for turning a product URL into a
 * tracked link, distinct from product-offer-query.ts's optional inline
 * `offerLink` field (a query may already carry a link for items it
 * returns; this operation is for generating one on demand for an
 * arbitrary product URL). Same PROVISIONAL status as the other operations
 * in this directory — see product-offer-query.ts's own doc for what that
 * means.
 *
 * This is the "Shopee Affiliate API link generator" step of the task's own
 * flow: product URL -> [this operation] -> affiliate URL ->
 * listings.affiliate_url -> /go/[listingId]. It is a standalone service
 * boundary, not auto-invoked by the provider's discoverProducts/fetchProducts
 * — see ../provider.ts's own doc for why linking generation is kept
 * separate rather than called once per discovered item.
 */

import type { GraphQlClientResult, GraphQlEndpointConfig, GraphQlRequestHeaders } from "../graphql-client";
import { executeGraphQlRequest } from "../graphql-client";

export interface GenerateAffiliateLinkInput {
  /** The Shopee product URL to generate a tracked link for. */
  productUrl: string;
  /** Optional sub-ID(s) for campaign/placement attribution, when Shopee's real API supports them — shape not confirmed, kept as a plain string list. */
  subIds?: string[];
}

/** PROVISIONAL response shape — field names are placeholders pending Shopee's confirmed schema. */
export interface GenerateAffiliateLinkResponse {
  shortLink: string;
}

/** PROVISIONAL — operation name and field selection are placeholders; see this module's own doc. */
const GENERATE_SHORT_LINK_DOCUMENT = `
  mutation GenerateShortLink($input: GenerateShortLinkInput!) {
    generateShortLink(input: $input) {
      shortLink
    }
  }
`;

interface GenerateAffiliateLinkEnvelope {
  generateShortLink: GenerateAffiliateLinkResponse | null;
}

function isHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);

    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * Generates one affiliate short link for `input.productUrl`. Rejects a
 * malformed/blank `productUrl` before ever building a request — the same
 * "reject obviously-bad input before touching the network" shape
 * executeGraphQlRequest itself uses for the endpoint.
 */
export async function generateAffiliateLink(
  config: GraphQlEndpointConfig,
  headers: GraphQlRequestHeaders | ((serializedBody: string) => GraphQlRequestHeaders),
  input: GenerateAffiliateLinkInput
): Promise<GraphQlClientResult<GenerateAffiliateLinkResponse>> {
  if (!input.productUrl || !isHttpUrl(input.productUrl)) {
    return {
      ok: false,
      error: { kind: "invalid_response", message: "productUrl must be a valid http(s) URL", retryable: false },
    };
  }

  const buildHeaders = typeof headers === "function" ? headers : () => headers;

  const result = await executeGraphQlRequest<GenerateAffiliateLinkEnvelope>(
    config,
    { query: GENERATE_SHORT_LINK_DOCUMENT, variables: { input }, operationName: "GenerateShortLink" },
    buildHeaders
  );

  if (!result.ok) {
    return result;
  }

  const payload = result.data.generateShortLink;

  if (payload === null || typeof payload.shortLink !== "string" || payload.shortLink.length === 0) {
    return {
      ok: false,
      error: { kind: "invalid_response", message: "generateShortLink response missing `shortLink`", retryable: false },
    };
  }

  return { ok: true, data: payload };
}
