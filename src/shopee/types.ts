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
  /** The product's own reference/list/"was" price — a marketplace CLAIM, never Cheapskit's own price history. */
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

/** Why a resolution/extraction/qualification attempt stopped, for the admin UI. */
export type ShopeeAnalysisFailureStatus =
  | "INVALID_URL"
  | "NOT_SHOPEE"
  | "RESOLUTION_FAILED"
  | "NEEDS_PRODUCT_DATA"
  | "AI_UNAVAILABLE"
  /** Server-side re-resolution of the affiliate URL did not identify the SAME shopId/itemId the browser capture reported — see analyze-captured.ts. Nothing is analyzed or persisted. */
  | "CAPTURE_IDENTITY_MISMATCH"
  /**
   * Cart-discount evidence path (analyze-cart-captured.ts) failure states —
   * the product page had no explicit reference price, so the admin
   * captured Shopee's own "Discount Detail" cart breakdown instead. Server
   * re-derives/re-validates every one of these itself; the extension's own
   * conclusion is never trusted blindly (task section 13).
   */
  | "CART_CAPTURE_IDENTITY_MISMATCH"
  | "CART_CAPTURE_INCOMPLETE"
  /** More than one payable product contributed to the captured subtotal, or the reported quantity could not be divided into a confident per-unit value — never allocated/guessed. */
  | "CART_CAPTURE_AMBIGUOUS"
  /** Subtotal / Product Discount / Voucher Discount / Saved / Total Amount do not arithmetically agree (beyond a small rounding tolerance). */
  | "CART_CAPTURE_INCONSISTENT"
  /** Product Discount was zero (or absent) — any apparent "discount" is voucher-only, which must never be presented as a genuine product markdown. */
  | "NO_PRODUCT_DISCOUNT"
  /**
   * The product-page Price Breakdown popup WAS captured, but its own
   * numbers do not arithmetically agree (see validate-price-breakdown.ts) —
   * e.g. Estimated Price does not match Original Price minus the shown
   * discounts within tolerance. Never silently falls back to a plain
   * struck-through price in this case (task Part A: a captured-but-broken
   * breakdown must be reported, not quietly ignored).
   */
  | "PRICE_BREAKDOWN_INCONSISTENT";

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

/** A factually qualifying deal that the deterministic filter rejected — never reached AI. */
export interface ShopeeNotADealResult {
  status: "NOT_A_DEAL";
  reason: "NO_CURRENT_PRICE" | "NO_REFERENCE_PRICE" | "PRICE_NOT_LOWER" | "BELOW_THRESHOLD" | "UNAVAILABLE";
  facts: ShopeeManualFacts;
}

export interface ShopeeJudgedResult {
  status: "IGNORE" | "WATCH" | "STRONG_DEAL" | "ALREADY_EXISTS";
  facts: ShopeeManualFacts;
  discountPercent: number;
  savingsAmount: number;
  score: number;
  verdictReason: string;
  /** Present only for STRONG_DEAL/ALREADY_EXISTS — the deal now visible in Admin -> Deals Worth Publishing. */
  dealId?: string;
  listingId?: string;
  /**
   * Present only when this result came from the cart-discount evidence
   * path (analyze-cart-captured.ts) AND a voucher was present in the
   * captured breakdown — CONDITIONAL, admin-facing display context only.
   * Never sent to DealJudge (task section 10: "AI must not use voucher to
   * establish whether the base markdown exists") and never used to compute
   * `discountPercent`/`savingsAmount` above, which are always based on
   * `facts.currentPrice`/`facts.referencePrice` (the genuine PRODUCT
   * discount) alone.
   */
  voucherPrice?: number;
  voucherSavings?: number;
  /**
   * Present only when the market-aware judge ran with product-identity
   * confidence high enough to query for Malaysia market observations (task
   * Part B section 16's "MALAYSIA MARKET" admin display section) — omitted
   * (not merely empty) when the benchmark had `INSUFFICIENT_EVIDENCE`, so
   * the admin UI can distinguish "we checked and found nothing" naturally
   * via absence rather than a separate flag.
   */
  marketBenchmark?: {
    officialRrp: number | null;
    medianMarketPrice: number | null;
    lowestCrediblePrice: number | null;
    observationCount: number;
    confidence: string;
    observations: Array<{ merchant: string; url: string; price: number; capturedAt: string }>;
  };
}

export type AnalyzeShopeeLinkResult = ShopeeAnalysisFailure | ShopeeNotADealResult | ShopeeJudgedResult;
