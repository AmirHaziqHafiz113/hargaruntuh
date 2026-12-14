/**
 * Shared contracts for the deal detection engine.
 *
 * Pure types only — no database, no network. Safe to import anywhere, though
 * the engine itself (repository.ts, evaluate.ts) is server-only.
 */

/**
 * Statuses allowed by `deals_status_check` in
 * supabase/migrations/0002_platform_foundation.sql.
 *
 * The engine only ever WRITES `active`, `candidate` and `expired`.
 * `rejected` and `hidden` are moderation decisions and are never touched by
 * automatic evaluation.
 */
export type DealStatus =
  | "candidate"
  | "active"
  | "expired"
  | "rejected"
  | "hidden";

/** The statuses automatic evaluation manages. */
export type ManagedDealStatus = Extract<
  DealStatus,
  "active" | "candidate" | "expired"
>;

/**
 * Who owns a deal row. Mirrors `deals_management_source_check` in
 * supabase/migrations/0004_deal_management.sql.
 *
 * `automated`: Cheapskit's evaluator manages this deal and may update or
 * expire it based on price history.
 * `manual`: an admin has taken ownership. Automatic evaluation must never
 * update, expire, or otherwise alter this row, regardless of its status.
 */
export type ManagementSource = "automated" | "manual";

/** One observation from `price_history`, newest first. */
export interface PriceObservation {
  id: number;
  price: number;
  observedAt: string;
}

/** The listing fields the engine needs. Nothing else is read. */
export interface ListingForEvaluation {
  listingId: string;
  /** Which `marketplaces` row this listing belongs to — used only to decide the source's deal evaluation policy (see source-policy.ts), never for scoring itself. */
  marketplaceId: string;
  /** The marketplace's slug, when known — used only by source-policy.ts to route source-verified marketplaces (e.g. shopee) away from the generic sweep. */
  marketplaceSlug?: string | null;
  currentPrice: number;
  rating: number | null;
  reviewCount: number | null;
}

/** Input to the pure scoring function. */
export interface PriceDropInput {
  currentPrice: number;
  /** The immediately preceding DISTINCT recorded price. */
  previousPrice: number;
  rating: number | null;
  reviewCount: number | null;
}

export interface ScoreComponents {
  priceDrop: number;
  savings: number;
  rating: number;
  reviews: number;
}

/** Stored verbatim in `deals.reason`. Contains no secrets and no external payloads. */
export interface DealReason {
  algorithmVersion: string;
  previousPrice: number;
  currentPrice: number;
  savingsAmount: number;
  discountPercent: number;
  components: ScoreComponents;
}

/** Output of the pure scoring function. */
export interface DealAssessment {
  /** True when the drop clears both the percent and the ringgit threshold. */
  qualifies: boolean;
  savingsAmount: number;
  discountPercent: number;
  score: number;
  components: ScoreComponents;
  /** Status a qualifying drop should take. Null when it does not qualify. */
  status: Extract<DealStatus, "active" | "candidate"> | null;
  reason: DealReason;
}

export type DealEvaluationErrorCode =
  | "listing_load_failed"
  | "price_history_failed"
  | "deal_write_failed"
  | "evaluation_failed";

export interface DealEvaluationIssue {
  /** Null for a batch-level failure that is not tied to one listing. */
  listingId: string | null;
  code: DealEvaluationErrorCode;
  message: string;
}

/**
 * Safe summary returned by `evaluateDeals()`.
 *
 * `qualifying` always equals `activated + candidates`.
 */
export interface DealEvaluationResult {
  /** Active listings examined. */
  evaluated: number;
  /** Listings whose price drop cleared both thresholds. */
  qualifying: number;
  /** Deals left in `active` by this run. */
  activated: number;
  /** Deals left in `candidate` by this run. */
  candidates: number;
  /** Managed deals transitioned to `expired` by this run. */
  expired: number;
  /** Listings the run wrote nothing for. */
  unchanged: number;
  errors: DealEvaluationIssue[];
}
