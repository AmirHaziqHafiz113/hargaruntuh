/**
 * Stage 14 — Multi-Retailer Expansion: shared contracts. Pure types, safe to import anywhere.
 *
 * Principle: a retailer is DATA (a registry entry + capabilities) plus, only where unavoidable, a small provider. The
 * rest of the pipeline is the existing generic one: NormalizedListing (ingestion/types.ts) -> canonical product identity
 * (catalog/product-identity) -> listing + price_history -> Stage 11 evidence -> deals -> Stage 12 -> Stage 13.
 */

export type RetailerCapability =
  | "DISCOVERY_SEARCH"
  | "CATEGORY_BROWSE"
  | "PRODUCT_DETAIL"
  | "PRICE"
  | "ORIGINAL_PRICE"
  | "STOCK"
  | "IMAGE"
  | "BRAND"
  | "MODEL"
  | "SKU"
  | "RATING"
  | "REVIEW_COUNT"
  | "PROMOTION"
  | "VOUCHER"
  | "SHIPPING"
  | "AFFILIATE_LINK";

export type AcquisitionMode = "API" | "APIFY" | "HTML_FETCH" | "SEARCH_DISCOVERY" | "MANUAL_EXTENSION" | "MANUAL_IMPORT";

/** How realistic it is to acquire this retailer — an honest classification, NOT a promise (nothing was probed). */
export type FeasibilityClass = "READY_EXISTING" | "PROVIDER_POSSIBLE" | "MANUAL_ONLY" | "AFFILIATE_ONLY" | "BLOCKED_OR_UNKNOWN";

export type RetailerKind = "marketplace" | "direct";

export type AcquisitionCostClass = "FREE_DB" | "FREE_FETCH" | "LOW_COST" | "PAID";

export type AffiliateState = "DIRECT_AFFILIATE" | "NETWORK_AFFILIATE" | "MARKETPLACE_AFFILIATE" | "NO_AFFILIATE" | "UNKNOWN";

/** Outcome of one retailer operation. Always scoped to ONE retailer: a failure here never blocks another retailer. */
export type RetailerOutcome =
  | "SUCCESS"
  | "NO_RESULTS"
  | "BLOCKED"
  | "RATE_LIMITED"
  | "PARSER_FAILED"
  | "IDENTITY_LOW"
  | "OUT_OF_STOCK"
  | "PRICE_MISSING"
  | "BUDGET_EXHAUSTED"
  | "HEADROOM_DEFERRED"
  | "UNSUPPORTED";

export interface RetailerBudgetPolicy {
  costClass: AcquisitionCostClass;
  /** Hard ceilings. A discovery run can never exceed `perRunRequests` for this retailer. */
  perRunRequests: number;
  dailyRequests: number;
  /** Estimated external requests for one detail fetch / one discovery call. */
  detailRequestEstimate: number;
  discoveryRequestEstimate: number;
  cooldownMinutes: number;
  timeoutMs: number;
  retryLimit: number;
}

export interface RetailerDefinition {
  id: string;
  displayName: string;
  /** Primary domain; `domainConfirmed` is true only for retailers already onboarded in production. */
  domain: string | null;
  domainConfirmed: boolean;
  country: "MY";
  kind: RetailerKind;
  feasibility: FeasibilityClass;
  /** Mode used to FIND candidates / to read one product's detail — they may differ. */
  discoveryMode: AcquisitionMode | null;
  detailMode: AcquisitionMode | null;
  capabilities: readonly RetailerCapability[];
  enabled: boolean;
  discoveryEnabled: boolean;
  detailEnabled: boolean;
  affiliate: { state: AffiliateState; network: string | null };
  /** Lower number = tried first. */
  sourcePriority: number;
  /**
   * May this retailer's CURRENT price serve as independent market evidence for other retailers' listings? Independent of
   * affiliate availability. Marketplaces are never independent evidence (Stage 11 rule).
   */
  evidenceEligible: boolean;
  budget: RetailerBudgetPolicy;
  /** Which provider implementation handles it (resolved lazily; see registry/providers.ts). */
  providerId: "shopee-bridge" | "html-fetch" | "manual";
  /** `marketplaces.slug` the retailer's listings are stored under, when onboarded. */
  marketplaceSlug: string | null;
  /** Free-text notes shown on the admin page (why this classification). */
  notes: string;
}

// ---- provider contract -----------------------------------------------------------------------------------------------

export interface ProviderBudget {
  /** Requests this provider call may still spend. Mutated by `spend`. */
  remaining: number;
  spent: number;
}

export interface DiscoveryRequest {
  keyword: string;
  category?: string | null;
  limit: number;
}

export interface DiscoveredCandidate {
  url: string;
  title: string | null;
  externalProductId: string | null;
}

export interface ProviderResult<T> {
  outcome: RetailerOutcome;
  data: T | null;
  requestsUsed: number;
  /** Fixed-vocabulary detail, never a URL, body or message. */
  detail: string | null;
}
