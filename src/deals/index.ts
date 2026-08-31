/**
 * Public surface of the deal engine.
 *
 * Server-only — importing this pulls in the service-role Supabase client.
 */

export { evaluateDeals } from "./evaluate";
export { assessDeal, findPreviousDistinctPrice } from "./score";
export { applyDealEvaluationPolicy, getDealEvaluationPolicy } from "./source-policy";
export type { DealEvaluationPolicy } from "./source-policy";
export {
  DEAL_ALGORITHM_VERSION,
  dealActivation,
  dealQualification,
} from "./config";
export type {
  DealAssessment,
  DealEvaluationErrorCode,
  DealEvaluationIssue,
  DealEvaluationResult,
  DealReason,
  DealStatus,
  ListingForEvaluation,
  ManagedDealStatus,
  ManagementSource,
  PriceDropInput,
  PriceObservation,
  ScoreComponents,
} from "./types";
