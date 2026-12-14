/**
 * Stage 12 — Marketing Automation Engine: shared contracts. Pure types only.
 *
 * The engine turns a VERIFIED Cheapskit deal into a marketing decision:
 *
 *   facts (stored evidence) -> eligibility -> score -> angle -> fatigue -> schedule -> platform copy -> claim validation
 *
 * Everything before "platform copy" is deterministic. AI (DeepSeek) only ever phrases text for a deal that already
 * passed the deterministic gates, and its output is checked claim-by-claim against the same stored facts.
 */

import type { ReferenceSource } from "@/intelligence/types";

/** Channels the engine can render for today. Adding one = a renderer + a registry entry (channels.ts); the core is unchanged. */
export type MarketingPlatform = "x" | "threads";

export type MarketingAngle =
  | "HISTORICAL_LOW"
  | "BELOW_MARKET"
  | "BIG_RM_SAVING"
  | "BIG_PERCENT_DISCOUNT"
  | "PREMIUM_DEAL"
  | "PRICE_DROP"
  | "POPULAR_PRODUCT"
  | "LIMITED_STOCK"
  | "VALUE_PICK";

export type StockState = "in_stock" | "low_stock" | "out_of_stock" | "unknown";

/** How strong a "lowest price" statement the stored history actually supports. */
export type HistoricalLowLevel = "all_time_observed" | "90_day" | null;

/** Everything the engine is allowed to know about a deal — assembled from stored rows by facts-loader.ts, never from AI. */
export interface MarketingDealFacts {
  dealId: string;
  listingId: string;
  productId: string;
  productName: string;
  brand: string | null;
  category: string | null;
  merchant: string | null;
  marketplaceName: string;
  productSlug: string | null;
  dealStatus: string;
  managementSource: "automated" | "manual";
  startsAt: string;
  expiresAt: string | null;
  /** When the deal row was created/activated — drives freshness. */
  dealCreatedAt: string;
  dealScore: number;
  currentPrice: number;
  /** The deal row's stored reference ("was") price. Only trusted when `referenceSource` is independent evidence. */
  referencePrice: number | null;
  stock: StockState;
  listingLastSeenAt: string | null;
  hasImage: boolean;
  hasDestination: boolean;
  /** Affiliate clicks on the product in the last 30 days, when known — a real audience signal, otherwise null. */
  clicks30d: number | null;
  /** Stage 11 snapshot (`deals.reason.priceIntelligence`) — null when the deal has none. */
  intelligence: MarketingIntelligence | null;
}

export interface MarketingIntelligence {
  computedAt: string;
  referenceSource: ReferenceSource;
  /** The FUSED reference price from the snapshot (independent evidence). The deal row's own reference_price may be a seller figure and is never used for claims. */
  referencePrice: number | null;
  confidence: "HIGH" | "MEDIUM" | "LOW" | "INSUFFICIENT";
  dealConfidence: "VERY_HIGH" | "HIGH" | "MEDIUM" | "LOW" | "INSUFFICIENT";
  safeForAutomatedActivation: boolean;
  unsafeReasons: string[];
  historicalPosition: string;
  marketPosition: string;
  marketMedian: number | null;
  marketRetailerCount: number;
  marketObservationCount: number;
  historyQuality: string | null;
  historyDistinctDays: number;
}

/** A previously created marketing/social post for fatigue control (any source — manual posts count too). */
export interface PriorPost {
  dealId: string | null;
  productId: string | null;
  merchant: string | null;
  category: string | null;
  platform: string;
  status: string;
  /** createdAt or publishedAt, whichever is the later "exposure" moment. */
  at: string;
  /** Deal price at the time of that post, when known. */
  priceAtPost: number | null;
  scheduledAt: string | null;
  /** The engine's suggested slot stored on a not-yet-scheduled candidate (null for posts without one). */
  suggestedAt?: string | null;
}

export interface EligibilityResult {
  eligible: boolean;
  /** Stable machine codes for every hard gate that failed. */
  blockers: EligibilityCode[];
  /** Human-readable sentences, same order as blockers. */
  reasons: string[];
  /** Non-blocking cautions the desk shows. */
  warnings: string[];
}

export type EligibilityCode =
  | "deal_not_active"
  | "deal_not_started"
  | "deal_expired"
  | "out_of_stock"
  | "missing_destination"
  | "missing_product_slug"
  | "missing_image"
  | "no_intelligence_snapshot"
  | "stage11_unsafe"
  | "no_independent_reference"
  | "low_confidence"
  | "stale_evidence"
  | "stale_price"
  | "stale_deal"
  | "no_real_saving";

/** The deterministic, independently verified economics every claim is checked against. */
export interface VerifiedEconomics {
  /** Null when the stored reference is not independent evidence (e.g. seller original price). */
  reference: number | null;
  savingRm: number | null;
  savingPct: number | null;
  marketMedian: number | null;
  /** RM below the independent market median (current < median), else null. */
  belowMarketRm: number | null;
  belowMarketPct: number | null;
  historicalLow: HistoricalLowLevel;
  /** True only when the deal has a genuine, stored expiry inside the next 24 hours. */
  endsWithin24h: boolean;
  lowStock: boolean;
}

export interface ScoreComponent {
  key: string;
  label: string;
  points: number;
  max: number;
  note: string;
}

export interface MarketingScore {
  total: number;
  components: ScoreComponent[];
  penalties: ScoreComponent[];
}

export interface AngleChoice {
  angle: MarketingAngle;
  /** Evidence sentences that justify the angle (shown on the desk, stored with the post). */
  evidence: string[];
  /** Every angle the evidence supported, best first. */
  supported: MarketingAngle[];
}

export interface FatigueResult {
  suppress: boolean;
  reason: string | null;
  /** True when a major new price drop let the deal bypass a cooldown that would otherwise have suppressed it. */
  bypassedCooldown: boolean;
  penalties: ScoreComponent[];
  warnings: string[];
}

export type ScheduleDecision =
  | { action: "POST_NOW"; at: string; reason: string }
  | { action: "SCHEDULE"; at: string; reason: string }
  | { action: "SKIP"; reason: string };

export interface ClaimViolation {
  code: string;
  detail: string;
}

export interface ValidationResult {
  valid: boolean;
  violations: ClaimViolation[];
}

export interface RenderedCopy {
  platform: MarketingPlatform;
  text: string;
  /** "deterministic" template or "ai" (DeepSeek phrasing that passed validation). */
  source: "deterministic" | "ai";
  validation: ValidationResult;
  variant: number;
}

export type MarketingDecisionAction = "PROMOTE" | "SKIP";

export interface MarketingPlan {
  dealId: string;
  decision: MarketingDecisionAction;
  /** Why a deal was skipped (first blocker / suppression / threshold), null when promoted. */
  skipReason: string | null;
  eligibility: EligibilityResult;
  economics: VerifiedEconomics;
  score: MarketingScore;
  angle: AngleChoice | null;
  fatigue: FatigueResult;
  /** Platforms the fatigue policy suppressed for this deal, with the reason. */
  suppressedPlatforms: Partial<Record<MarketingPlatform, string>>;
  /** Per-platform schedule decision (only for promoted deals). */
  schedule: Partial<Record<MarketingPlatform, ScheduleDecision>>;
  /** Deterministic previews, one per platform (AI copy is generated later, only when persisting). */
  previews: Partial<Record<MarketingPlatform, RenderedCopy>>;
}
