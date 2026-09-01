/** Public surface of the continuous deal-watcher foundation. */
export { assessDealWatchTarget, MIN_PRODUCT_LINKS_FOR_HUB, MIN_STRUCTURED_PRODUCTS_FOR_HUB, type AssessDealWatchTargetInput, type DealWatchTargetAssessment } from "./assess-watch-target";
export { checkDealWatchPage } from "./check-deal-watch-page";
export { extractCardLocalFacts, type CardLocalFacts } from "./card-local-facts";
export {
  MAX_LINKS_SCANNED_PER_WATCH_PAGE,
  MAX_NEW_PRODUCTS_PER_WATCH_CHECK,
  WATCH_PAGE_MIN_INTERVAL_SECONDS,
} from "./config";
export { passesCheapDealFilter, type CheapDealFilterInput, type CheapDealFilterResult } from "./deal-filter";
export { createNoOpDealJudge } from "./deal-judge";
export { findPriceChangedUrls } from "./determine-inspection-targets";
export { loadDueWatchTargets, type DueWatchTarget } from "./due-watch-targets";
export { computeProductStateFingerprint, isCurrentFingerprintVersion, type FingerprintableProductState } from "./fingerprint";
export { handOffDealWatchCandidates, type DealWatchHandoffTarget } from "./handoff";
export { inspectCandidateProductPage } from "./inspect-candidate";
export { inspectWatchPage, type WatchPageDiagnosticResult, type WatchPageDiagnosticSignal } from "./inspect-watch-page";
export { countJsonLdEntities, type JsonLdEntityCounts } from "./jsonld-entity-count";
export { loadKnownListingPrices } from "./known-listing-prices";
export { processOneWatchTarget, type ProcessWatchTargetResult } from "./process-watch-target";
export { extractDealPageProductSignals, type DealPageProductSignals } from "./product-card-extractor";
export {
  auditEmbeddedProductData,
  classifyWatchPageRendering,
  type EmbeddedDataAudit,
  type RenderingAssessment,
  type RenderingClassification,
} from "./rendering-classification";
export { runDealWatchCheck, type DealWatchCheckSummary, type RunDealWatchCheckOptions } from "./run-deal-watch-check";
export type {
  DealJudge,
  DealJudgeInput,
  DealJudgeVerdict,
  DealJudgeVerdictLabel,
  DealWatchRetailerContext,
  WatchPageCheckResult,
  WatchProductCandidate,
  WatchProductSignal,
  WatchTarget,
} from "./types";
export { stripTrackingQueryParams } from "./url-normalize";
export { extractDealPageProductLinks } from "./watch-page-links";
export {
  loadKnownProductUrls,
  loadProductUrlsDiscoveredFrom,
  loadWatchSnapshot,
  loadWatchTargets,
  markDiscoveredPageNotWatchable,
  registerNewProductLinks,
  saveWatchSnapshot,
  type WatchSnapshot,
  type WatchSnapshotLookup,
} from "./watch-page-repository";
