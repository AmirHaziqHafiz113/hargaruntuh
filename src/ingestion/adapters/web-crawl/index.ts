/** Public surface of the web-crawl adapter foundation (Promo Discovery Phase 3). Not imported by src/ingestion/registry.ts — see adapter.ts's own doc for why. */
export { createWebCrawlAdapter, type WebCrawlAdapterOptions } from "./adapter";
export { collectProductPreview, type CollectorTarget, type CollectProductPreviewResult, type ProductPreviewItem, type ProductPreviewStatus } from "./collector";
export { checkWebCrawlSourceReadiness, MAX_PRODUCT_PREVIEW_LIMIT, MAX_UNKNOWN_PREVIEW_CANDIDATES, type WebCrawlSourceReadiness } from "./configuration";
export { confirmProduct, type ConfirmationSignals } from "./confirm";
export {
  extractJsonLdBlocks,
  extractOfferFacts,
  extractProductFromHtml,
  findJsonLdProductNodes,
  normalizeAvailability,
  type ExtractionContext,
  type OfferFacts,
} from "./extract";
export { isRetailerProductIngestionReady, type IngestionReadinessInput } from "./ingestion-gate";
export { normalizeRetailerCatalogItem, type WebCrawlNormalizeContext } from "./normalize";
export { assessPriceObservability, type PriceFacts } from "./price";
export {
  AVAILABILITY_STATUSES,
  EXTRACTION_METHODS,
  PRICE_STATUSES,
  PRODUCT_OUTCOMES,
  type AvailabilityStatus,
  type ExtractionMethod,
  type PriceObservation,
  type PriceStatus,
  type ProductConfirmation,
  type ProductOutcome,
  type RetailerCatalogItem,
  type RetailerProductExtractionResult,
} from "./types";
