/**
 * Public surface of the Shopee feed-mapping layer — column mapping
 * (mapping.ts) and dry-run analysis (dry-run.ts) over an already-parsed feed
 * (src/ingestion/feed/). See mapping.ts's module doc for how this fits into
 * the task's "Raw feed file -> FeedReader -> ShopeeFeedMapper ->
 * ShopeeCatalogItem -> existing Shopee normalizer -> NormalizedListing"
 * pipeline.
 */

export type { DryRunResult, DryRunRowOutcome, DryRunSummary, DuplicateIdentityGroup, VariantGroup } from "./dry-run";
export { analyzeShopeeFeedRows } from "./dry-run";
export {
  isNumericShopeeFeedField,
  mapFeedRowToShopeeCatalogItem,
  REQUIRED_SHOPEE_FEED_FIELDS,
  SHOPEE_FEED_LOGICAL_FIELDS,
  validateShopeeFeedMapping,
} from "./mapping";
export type { MappingValidationIssue, MappingValidationResult, ShopeeFeedColumnMapping, ShopeeFeedLogicalField } from "./mapping";
