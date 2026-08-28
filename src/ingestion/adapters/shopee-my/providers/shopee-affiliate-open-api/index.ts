/**
 * Public surface of the Shopee Affiliate Open API (Malaysia) provider
 * foundation. See provider.ts's own module doc for the full layering:
 * GraphQL transport -> auth/signing -> Shopee Affiliate operations ->
 * response mapping -> ShopeeCatalogItem -> the EXISTING Cheapskit
 * normalizer (../../normalize.ts, untouched).
 *
 * NOT registered in src/ingestion/registry.ts by this task — see the
 * report this shipped under for why. Every internal module
 * (graphql-client.ts, auth.ts, operations/*.ts, mapping.ts) is also
 * directly importable for focused unit tests, but this is the intended
 * entry point for a future caller.
 */

export { createUnverifiedSigningStrategy, toBuildGraphQlHeaders } from "./auth";
export type { AffiliateSigningStrategy, ShopeeAffiliateCredentials, SigningInput } from "./auth";
export {
  checkShopeeAffiliateOpenApiConfiguration,
  loadShopeeAffiliateOpenApiConfig,
} from "./configuration";
export type { ShopeeAffiliateOpenApiConfig } from "./configuration";
export {
  executeGraphQlRequest,
} from "./graphql-client";
export type {
  BuildGraphQlHeaders,
  GraphQlClientError,
  GraphQlClientResult,
  GraphQlEndpointConfig,
  GraphQlErrorDetail,
  GraphQlErrorKind,
  GraphQlRequestBody,
  GraphQlRequestHeaders,
} from "./graphql-client";
export { applyAffiliateLink, mapProductNodeToShopeeCatalogItem } from "./mapping";
export { generateAffiliateLink } from "./operations/affiliate-link";
export type { GenerateAffiliateLinkInput, GenerateAffiliateLinkResponse } from "./operations/affiliate-link";
export { queryConversionReport } from "./operations/conversion-report";
export type {
  ConversionRecord,
  ConversionReportQueryInput,
  ConversionReportQueryResponse,
} from "./operations/conversion-report";
export { lookupProduct } from "./operations/product-lookup";
export type { ProductLookupInput, ProductLookupResponseNode } from "./operations/product-lookup";
export { queryProductOffers } from "./operations/product-offer-query";
export type {
  ProductOfferQueryInput,
  ProductOfferQueryPageInfo,
  ProductOfferQueryResponse,
  ProductOfferQueryResponseNode,
} from "./operations/product-offer-query";
export {
  ShopeeAffiliateOpenApiError,
  ShopeeAffiliateOpenApiProvider,
  createShopeeAffiliateOpenApiProviderFromEnv,
} from "./provider";
export type { ShopeeAffiliateOpenApiProviderOptions } from "./provider";
