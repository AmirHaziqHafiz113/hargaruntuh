/** Public surface of the continuous deal-watcher foundation. */
export { checkDealWatchPage } from "./check-deal-watch-page";
export {
  MAX_LINKS_SCANNED_PER_WATCH_PAGE,
  MAX_NEW_PRODUCTS_PER_WATCH_CHECK,
  WATCH_PAGE_MIN_INTERVAL_SECONDS,
} from "./config";
export { passesCheapDealFilter, type CheapDealFilterInput, type CheapDealFilterResult } from "./deal-filter";
export { createNoOpDealJudge } from "./deal-judge";
export { computeWatchFingerprint } from "./fingerprint";
export { handOffDealWatchCandidates, type DealWatchHandoffTarget } from "./handoff";
export { inspectCandidateProductPage } from "./inspect-candidate";
export { processOneWatchTarget, type ProcessWatchTargetResult } from "./process-watch-target";
export { runDealWatchCheck, type DealWatchCheckSummary, type RunDealWatchCheckOptions } from "./run-deal-watch-check";
export type {
  DealJudge,
  DealJudgeInput,
  DealJudgeVerdict,
  DealJudgeVerdictLabel,
  DealWatchRetailerContext,
  WatchPageCheckResult,
  WatchProductCandidate,
  WatchTarget,
} from "./types";
export { extractDealPageProductLinks } from "./watch-page-links";
export {
  loadKnownProductUrls,
  loadWatchSnapshot,
  loadWatchTargets,
  registerNewProductLinks,
  saveWatchSnapshot,
  type WatchSnapshot,
  type WatchSnapshotLookup,
} from "./watch-page-repository";
