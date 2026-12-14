/**
 * Stage 13 — Performance / Affiliate / Learning Intelligence: shared contracts. Pure types.
 *
 * Stage 13 OBSERVES, ANALYZES and RECOMMENDS. It never mutates discovery targets/weights, marketing thresholds,
 * posting policy, schedules, deal rules or evidence rules (that is Stage 15). Everything here is derived from rows
 * Cheapskit really has: affiliate clicks, social posts, deals, listings, products, import runs, discovery selections.
 * There is NO impression, CTR, conversion, sales, revenue, EPC or ROI data — and nothing in this module computes any.
 */

export type ConfidenceLevel = "INSUFFICIENT_DATA" | "EARLY_SIGNAL" | "MODERATE_SIGNAL" | "STRONG_SIGNAL";
export type AttributionQuality = "FULL" | "PARTIAL" | "MINIMAL" | "UNATTRIBUTED";
export type ReadinessStatus = "HEALTHY" | "PARTIAL" | "DEGRADED" | "INSUFFICIENT_DATA";
export type ProofState = "PASS" | "WAITING" | "INSUFFICIENT_DATA" | "FAIL";

// ---- raw rows (already narrowed by the repository; no personal identifiers are ever loaded) ---------------------------

export interface ClickRow {
  /** affiliate_clicks.id — the click event id. */
  id: number;
  listingId: string;
  dealId: string | null;
  productId: string | null;
  marketplaceId: string;
  campaign: string | null;
  source: string | null;
  placement: string | null;
  clickedAt: string;
}

export interface PostRow {
  id: string;
  dealId: string | null;
  productId: string | null;
  platform: string;
  status: string;
  campaignId: string | null;
  createdAt: string;
  publishedAt: string | null;
  scheduledAt: string | null;
  generationSource: string;
  /** Stage 12 marketing metadata (null for manual posts and before migration 0034). */
  angle: string | null;
  variant: string | null;
  marketingScore: number | null;
}

export interface DealRow {
  id: string;
  status: string;
  listingId: string;
  detectedAt: string;
}

export interface ListingRow {
  id: string;
  productId: string;
  productName: string;
  productSlug: string | null;
  category: string | null;
  marketplaceId: string;
  marketplaceName: string;
  merchantName: string | null;
  isActive: boolean;
}

/** A consumed Smart Discovery selection and the listings its scheduled run persisted. */
export interface SelectionRow {
  id: string;
  targetId: string | null;
  keyword: string;
  category: string;
  importRunId: string | null;
  /** data_sources.slug of the import run that executed it, when the run is in the loaded window. */
  dataSource?: string | null;
  consumedAt: string | null;
  listingIds: string[];
}

export interface RunRow {
  id: string;
  startedAt: string;
  dataSource: string | null;
  trigger: string | null;
  itemsReceived: number;
  itemsProcessed: number;
  /** Shopee verification report `verified` count, when the run carries one. */
  verified: number | null;
}

export interface WindowCounts {
  c7: number;
  p7: number;
  c30: number;
  p30: number;
  c90: number;
}

export interface PerformanceInput {
  now: Date;
  clicks: ClickRow[];
  /** True when more clicks exist in the window than were loaded; dimension breakdowns are then a sample. */
  clicksTruncated: boolean;
  /** Exact click totals (database counts, not derived from the loaded sample); null when unavailable. */
  windowCounts: WindowCounts | null;
  posts: PostRow[];
  postsTruncated: boolean;
  deals: Map<string, DealRow>;
  listings: Map<string, ListingRow>;
  /** Listing ids that exist in the clicks but whose details were not loaded (lookup cap). */
  listingsNotLoaded: Set<string>;
  selections: SelectionRow[];
  runs: RunRow[];
  funnelCounts: { listingsIngested: number | null; dealsActive: number | null };
  capabilities: { marketingColumns: boolean; productOnClicks: boolean };
  /** Human-readable load problems (a query that failed or fell back). */
  loadWarnings: string[];
}

// ---- attribution ------------------------------------------------------------------------------------------------------

export type AttributionFlag =
  | "orphan_campaign"
  | "ambiguous_post"
  | "post_version_chosen"
  | "deal_inferred_from_post"
  | "deal_not_found"
  | "missing_deal_link"
  | "missing_product_link"
  | "listing_not_found"
  | "details_not_loaded"
  | "ambiguous_listing_relationship"
  | "click_before_publish"
  | "click_on_unpublished_post"
  | "inactive_listing";

export interface AttributedClick {
  click: ClickRow;
  quality: AttributionQuality;
  post: PostRow | null;
  deal: DealRow | null;
  listing: ListingRow | null;
  selection: SelectionRow | null;
  flags: AttributionFlag[];
}

// ---- signals / recommendations --------------------------------------------------------------------------------------

export type SignalType =
  | "ANGLE_OUTPERFORMS"
  | "ANGLE_UNDERPERFORMS"
  | "PLATFORM_OUTPERFORMS"
  | "VARIANT_OUTPERFORMS"
  | "TIME_WINDOW_OUTPERFORMS"
  | "CATEGORY_RISING"
  | "CATEGORY_DECLINING"
  | "PRODUCT_INTEREST_RISING"
  | "PRODUCT_INTEREST_DECLINING"
  | "MERCHANT_INTEREST_RISING"
  | "FATIGUE_SIGNAL"
  | "DISCOVERY_TARGET_HIGH_INTEREST"
  | "DISCOVERY_TARGET_LOW_INTEREST"
  | "INSUFFICIENT_DATA";

export interface SignalEntity {
  kind: "angle" | "platform" | "variant" | "time_window" | "category" | "product" | "merchant" | "discovery_target" | "area";
  key: string;
  label: string;
}

export interface SignalEvidence {
  /** e.g. "published posts, clicks within 48h of publishing" or "7d vs prior 7d". */
  window: string;
  sampleSize: number;
  /** Distinct posts / products / selections the sample spans. */
  entities: number;
  distinctDays: number;
  /** Plain metric facts shown next to the signal (no derived impression/CTR/revenue figures). */
  metrics: Record<string, number | string | null>;
}

/** A machine-readable OBSERVATION. The statement is deliberately non-causal ("associated with"). */
export interface LearningSignal {
  kind: "OBSERVATION";
  id: string;
  type: SignalType;
  entity: SignalEntity;
  confidence: ConfidenceLevel;
  evidence: SignalEvidence;
  statement: string;
}

/** A RECOMMENDATION built from a signal. Stage 13 never acts on it: `autoAllowed` is the literal `false`. */
export interface Recommendation {
  kind: "RECOMMENDATION";
  id: string;
  signalType: SignalType;
  entity: SignalEntity;
  suggestedAction: string;
  reason: string;
  evidence: SignalEvidence;
  confidence: ConfidenceLevel;
  autoAllowed: false;
}

// ---- feedback providers (read-only foundations for Stage 15) -----------------------------------------------------------

export interface DiscoveryPerformanceSignal {
  readOnly: true;
  target: string | null;
  category: string | null;
  /** Advisory only, in Stage 10 score points; nothing applies it. */
  scoreAdjustmentSuggestion: number;
  confidence: ConfidenceLevel;
  evidenceWindow: string;
  sampleSize: number;
  reason: string;
}

export interface MarketingPerformanceSignal {
  readOnly: true;
  platform: string | null;
  angle: string | null;
  variant: string | null;
  category: string | null;
  suggestedAdjustment: "prefer" | "deprioritise" | "none";
  confidence: ConfidenceLevel;
  evidenceWindow: string;
  sampleSize: number;
  reason: string;
}
