/**
 * Manual Shopee affiliate-link intake — shared contracts.
 *
 * This is a DIFFERENT pipeline from the website Retailer Scout/watcher
 * (src/watcher/, src/operations/retailers/, src/deals/website-*.ts): an
 * admin pastes ONE Shopee affiliate link, Cheapskit resolves it, extracts
 * whatever product facts are legitimately available, and judges it —
 * nothing here crawls, schedules, or discovers pages. Pure types only.
 *
 * `ShopeeManualFacts` is the normalized "marketplace deal input" shape task
 * section 6 asks for: downstream deal logic (the deterministic filter,
 * DealJudge, deal persistence) reads only this shape, never caring whether
 * it came from manual link resolution, a future Shopee API, or a feed.
 */

import type { AvailabilityStatus } from "@/ingestion/adapters/web-crawl/types";
import type { ShopeeResolutionDiagnostic } from "./resolve-link";

export const SHOPEE_PRICE_QUALIFIERS = ["NORMAL", "AFTER_VOUCHER", "UNKNOWN"] as const;
export type ShopeePriceQualifier = (typeof SHOPEE_PRICE_QUALIFIERS)[number];

export interface ShopeeManualFacts {
  marketplace: "shopee";
  /** Shopee's own item id — the core external identity. */
  itemId: string;
  /** Shopee's own shop id — the other half of the external identity. */
  shopId: string;
  title: string;
  /** Shopee's own canonical product-page URL (never the affiliate link) — used for identity/dedupe. */
  canonicalUrl: string;
  /** The EXACT URL the admin pasted — sacred, never rewritten, never stripped. */
  affiliateUrl: string;
  imageUrl: string | null;
  currentPrice: number | null;
  /**
   * `AFTER_VOUCHER` means `currentPrice` is CONDITIONAL on a voucher the
   * buyer may or may not receive (task: "AFTER-VOUCHER SAFETY") — never
   * displayed/claimed as an unconditional price when this is set. Cheapskit
   * may still compare it against the Malaysia retail benchmark.
   */
  priceQualifier: ShopeePriceQualifier;
  /**
   * Shopee's own reference/list/"was" price — a marketplace CLAIM, never
   * Cheapskit's own price history, and now OPTIONAL, SECONDARY evidence
   * only (task: "Shopee seller Original Price is OPTIONAL information
   * only" — the Malaysia retail benchmark, not this field, is what
   * primarily determines deal qualification; see market-qualify.ts).
   */
  referencePrice: number | null;
  currency: string;
  availability: AvailabilityStatus | null;
  /** Best-effort shop/seller display name, when discoverable. Never guessed. */
  shopName: string | null;
}

/**
 * `ShopeeManualFacts` with `currentPrice` narrowed to a real number — the
 * shape every caller of the shared deal pipeline (runShopeeDealPipeline,
 * analyze.ts) must already have proven, whether facts came from the
 * server-side extractor (analyze.ts) or from a browser-captured, re-verified
 * payload (analyze-captured.ts). Never constructed directly from untrusted
 * input — see validate-captured-facts.ts for that boundary.
 */
export type ShopeeManualFactsWithPrice = Omit<ShopeeManualFacts, "currentPrice"> & { currentPrice: number };

/**
 * Why a resolution/extraction/qualification attempt stopped, for the admin
 * UI. `NO_PRODUCT_DISCOUNT`/`PRICE_BREAKDOWN_INCONSISTENT` were retired
 * (task: "STOP trying to make Shopee's Product Discount / Original Price
 * popup a required source of truth... It must not block analysis") — a
 * captured Price Breakdown that fails its own arithmetic check is now
 * simply dropped as unusable SECONDARY metadata rather than blocking the
 * whole analysis; see analyze-captured.ts.
 */
export type ShopeeAnalysisFailureStatus =
  | "INVALID_URL"
  | "NOT_SHOPEE"
  | "RESOLUTION_FAILED"
  | "NEEDS_PRODUCT_DATA"
  | "AI_UNAVAILABLE"
  /** Server-side re-resolution of the affiliate URL did not identify the SAME shopId/itemId the browser capture reported — see analyze-captured.ts. Nothing is analyzed or persisted. */
  | "CAPTURE_IDENTITY_MISMATCH";

export interface ShopeeAnalysisFailure {
  status: ShopeeAnalysisFailureStatus;
  reason: string;
  /** Present only for a RESOLUTION_FAILED caused by identity extraction failing on an otherwise-recognised Shopee page — safe (no tracking values, no affiliate URL) hostname/path/query-key facts so a future failure is diagnosable without guessing. */
  diagnostic?: ShopeeResolutionDiagnostic;
  /**
   * Present only for NEEDS_PRODUCT_DATA — the identity the server's own
   * resolver already confirmed (resolve-link.ts ran successfully; only the
   * PAGE FACTS were unreadable server-side). The admin UI's "Capture from
   * Shopee" browser-capture bridge needs these so the extension can verify
   * the Shopee tab it opens resolves to this SAME product before ever
   * extracting anything (task section 5).
   */
  shopId?: string;
  itemId?: string;
}

/**
 * The link resolved to a REAL, recognised Shopee page — this is NOT an
 * error, and the admin UI must never show it with the same alarming
 * styling as `ShopeeAnalysisFailure` — but Shopee's own server-side
 * redirect exposed no identifiable product identity (e.g. a category page
 * carrying only affiliate-attribution query state such as `mmp_pid`/
 * `utm_*` — none of which are ever interpreted as a product id). Recovered
 * by browser capture in DISCOVER_IDENTITY_CAPTURE mode
 * (analyze-captured.ts): the admin opens the ORIGINAL affiliate URL in
 * their own browser, Shopee's client-rendered SPA flow settles on the real
 * product page, and the extension discovers shopId/itemId from THAT page's
 * own URL instead.
 */
export interface ShopeeBrowserResolutionRequired {
  status: "BROWSER_RESOLUTION_REQUIRED";
  reason: string;
  /** Safe (no tracking values) hostname/path/query-key-NAME facts about the page the server actually landed on — never the affiliate URL, never a query VALUE. */
  diagnostic?: ShopeeResolutionDiagnostic;
}

/** A factually qualifying deal that the deterministic filter rejected — never reached AI. */
export interface ShopeeNotADealResult {
  status: "NOT_A_DEAL";
  reason: "NO_CURRENT_PRICE" | "NO_REFERENCE_PRICE" | "PRICE_NOT_LOWER" | "BELOW_THRESHOLD" | "UNAVAILABLE";
  facts: ShopeeManualFacts;
}

/**
 * A genuine DATA GAP, not a bad deal (task: "Do not reject a product
 * merely because Cheapskit lacks data") — Shopee's own price capture
 * succeeded fine, but Cheapskit found NEITHER a credible Malaysia retail
 * benchmark NOR any Shopee-listed reference price to compare against at
 * all. Deliberately a SEPARATE status from `ShopeeNotADealResult`'s
 * `NO_REFERENCE_PRICE` — that phrasing ("No reference/original price
 * could be read") wrongly implies a Shopee CAPTURE problem when the real
 * cause is Cheapskit's own retail evidence being incomplete for this
 * product today.
 */
export interface ShopeeMarketBenchmarkUnavailable {
  status: "MARKET_BENCHMARK_UNAVAILABLE";
  reason: string;
  facts: ShopeeManualFacts;
  /** Deterministic price-intelligence diagnostics (automated runs): why the evidence was/was not enough. Never model output. */
  priceIntelligence?: import("@/intelligence/snapshot").PriceIntelligenceSnapshot;
}

export interface ShopeeJudgedResult {
  status: "IGNORE" | "WATCH" | "STRONG_DEAL" | "ALREADY_EXISTS";
  facts: ShopeeManualFacts;
  /**
   * Computed against `evidenceType`'s own referencePrice below — this IS
   * `realDiscountPercent`/`realSavings` (the PRIMARY metric) when
   * `evidenceType === "MALAYSIA_RETAIL_BENCHMARK"`; only ever a
   * Shopee-vs-Shopee-own-claim figure in the legacy `RETAILER_REFERENCE`
   * fallback, when no retail benchmark could be computed at all.
   */
  discountPercent: number;
  savingsAmount: number;
  score: number;
  verdictReason: string;
  /** Present only for STRONG_DEAL/ALREADY_EXISTS — the deal now visible in Admin -> Deals Worth Publishing. */
  dealId?: string;
  listingId?: string;
  /** Cost-optimization (task Part B section 9) — true only when this ALREADY_EXISTS result was produced by the cross-batch recent-analysis-reuse short-circuit (no qualifyShopeeDealAgainstMarket/Tavily/DeepSeek call at all this run), as opposed to the plain "identical price+reference after a fresh qualification" case. Admin/queue UI display only — never changes the deal itself. */
  recentAnalysisReused?: boolean;
  /**
   * Which evidence qualified this deal (task: "Malaysia retail benchmark is
   * now PRIMARY"). `RETAILER_REFERENCE` is the legacy fallback — Shopee's
   * own reference price — used ONLY when no retail benchmark could be
   * computed at all; see market-qualify.ts.
   */
  evidenceType?: "MALAYSIA_RETAIL_BENCHMARK" | "RETAILER_REFERENCE" | "CHEAPSKIT_PRICE_HISTORY";
  /** Deterministic price-intelligence diagnostics for this verdict (automated runs). */
  priceIntelligence?: import("@/intelligence/snapshot").PriceIntelligenceSnapshot;
  /**
   * Shopee's own declared reference/"original" price — now OPTIONAL,
   * SECONDARY display context only ("Shopee-listed reference", task section
   * 14), never the primary discount driver. Mirrors `facts.referencePrice`
   * for convenience.
   */
  sellerOriginalPrice?: number;
  /** Present only when a captured Price Breakdown popup validated successfully — secondary "Shopee-listed reference" context. */
  sellerProductDiscount?: number;
  /**
   * Present only when the captured Price Breakdown popup showed a voucher
   * discount on top of the genuine product markdown — CONDITIONAL,
   * admin-facing display context only. Never sent to DealJudge and never
   * used to compute `discountPercent`/`savingsAmount` above.
   */
  voucherPrice?: number;
  voucherSavings?: number;
  /**
   * Present whenever the Malaysia retail benchmark found ANY usable
   * evidence (official RRP and/or credible retailer observations) —
   * omitted (not merely empty) when there was none at all, so the admin UI
   * can distinguish "we checked and found nothing" naturally via absence
   * rather than a separate flag.
   */
  marketBenchmark?: {
    officialRrp: number | null;
    /** Source URL for officialRrp — task: "Official RRP... [View source]". */
    officialRrpUrl: string | null;
    medianRetailPrice: number | null;
    lowestRetailPrice: number | null;
    retailerCount: number;
    confidence: string;
    observations: Array<{ merchantName: string; price: number; url: string; observedAt: string; identityConfidence: string }>;
  };
  /** Derived comparison metrics against marketBenchmark — present exactly when marketBenchmark is. */
  comparison?: {
    vsLowestRetailSavings: number | null;
    vsLowestRetailDiscountPercent: number | null;
    /** vs the OFFICIAL RRP specifically — always labelled "vs Official RRP" wherever shown, never conflated with the primary retail-median discount (task: "clearly label it... Do not call it typical market saving"). */
    vsRrpSavings: number | null;
    vsRrpDiscountPercent: number | null;
  };
}

export type AnalyzeShopeeLinkResult =
  | ShopeeAnalysisFailure
  | ShopeeBrowserResolutionRequired
  | ShopeeNotADealResult
  | ShopeeMarketBenchmarkUnavailable
  | ShopeeJudgedResult;
