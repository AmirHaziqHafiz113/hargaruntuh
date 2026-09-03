/**
 * Shared contracts for the continuous deal-watcher (task: "Continuous
 * Deal-Watcher MVP Foundation"). Pure types only — no database, no
 * network.
 */

import type { AvailabilityStatus, CurrentPriceEvidence, PriceExtractionSignals, ReferencePriceEvidence } from "@/ingestion/adapters/web-crawl/types";
import type { NormalizedListing } from "@/ingestion/types";

/**
 * Everything a watcher step needs to know about the retailer it is
 * checking — the watcher's own counterpart to collector.ts's
 * `CollectorTarget`, extended with the fields the watcher additionally
 * needs (sourceSlug for the ingestion handoff, retailerName for the
 * DealJudge's own input).
 */
export interface DealWatchRetailerContext {
  dataSourceId: string;
  /** Must match an existing, active `data_sources.slug` — required by runIngestion() (see handoff.ts). */
  sourceSlug: string;
  hostname: string;
  marketplaceSlug: string;
  merchantName: string;
  externalMerchantId: string;
  retailerName: string;
}

/** One watch (deal/sale/clearance) target — a `discovered_pages` row classified `page_type = 'sale'`. Never a general catalogue root (task item 1). */
export interface WatchTarget {
  discoveredPageId: string;
  url: string;
  normalizedUrl: string;
}

/**
 * One product card's normalized, lightweight state as observed on a deal
 * page (task item 4) — url and (when reliably available) title/currentPrice/
 * referencePrice/availability. A bare product link with no matching
 * structured data still produces a signal, just with every optional field
 * null (see product-card-extractor.ts's own doc: never a guessed price).
 */
export interface WatchProductSignal {
  url: string;
  title: string | null;
  currentPrice: number | null;
  referencePrice: number | null;
  availability: AvailabilityStatus | null;
  /**
   * A card-local "-NN%" discount badge, when found in the SAME structural
   * context as the product link (never a whole-document scan — see
   * card-local-facts.ts). A lightweight discovery/priority signal only:
   * it must NEVER by itself create or activate a verified Cheapskit deal —
   * that truth still comes exclusively from product-detail extraction ->
   * price_history -> deal-filter.ts/deal-judge.ts (see deal-safety.test.ts).
   */
  discountPercent: number | null;
}

export type WatchPageCheckResult =
  | { status: "unchanged"; watchUrl: string; productsSeen: number }
  /**
   * The FIRST-EVER check of this watch page under the CURRENT fingerprint
   * algorithm version (task item 6) — either genuinely never checked
   * before, or last checked under an OLDER fingerprint version (e.g. V1's
   * link-only algorithm) whose stored value can never match a current one.
   * Every product-card signal currently on the page is registered into
   * `discovered_pages` as the starting baseline and the versioned
   * fingerprint is saved — but `productsSeen` cards are deliberately NEVER
   * surfaced as "new" candidates. A brand-new (or freshly re-baselined)
   * watch target's entire existing lineup is not a sudden wave of new
   * deals; only ADDITIONS/CHANGES after this baseline is established are
   * ever inspected/judged/ingested (task: "do not create a notification/
   * social storm").
   */
  | { status: "baseline"; watchUrl: string; productsSeen: number }
  /**
   * The URL/route evidence and/or page content does not structurally look
   * like a product collection (task item 2/3) — e.g. a terms page, a guide/
   * article, or a campaign page with no real product cards. The caller
   * (check-deal-watch-page.ts) flips this page's `discovered_pages.page_type`
   * to `'other'` so the due-watch-target query (due-watch-targets.ts) never
   * selects it again — this status is reported once, at the check that
   * discovered it, not on every subsequent tick.
   */
  | { status: "not_watchable"; watchUrl: string; reason: string }
  | {
      status: "changed";
      watchUrl: string;
      productsSeen: number;
      /** Product URLs not previously known for this source at all (task item 7A). */
      newUrls: string[];
      /** Known product URLs whose deal-page currentPrice differs from the currently stored Cheapskit listing price (task item 7B). */
      priceChangedUrls: string[];
      /**
       * Known (not new — see newUrls), still-present product URLs whose
       * card-local discountPercent (card-local-facts.ts) differs from the
       * LAST observed value for that exact product (task item 7C — the
       * fix for a price-hidden deal hub like Senheng, where currentPrice
       * is always null so 7B alone can never fire). A discount-percent
       * change is a TRIGGER to inspect the product's own detail page — see
       * WatchProductSignal's own doc: never itself a price, never itself a
       * deal.
       */
      discountChangedUrls: string[];
      /** Previously-known product URLs no longer present on the page — informational only (task item 11): never triggers a delete/price-zero/expiry on its own. */
      removedUrls: string[];
    }
  /**
   * Any failure (fetch: 403/429/timeout/network; or an unexpected parsing
   * error) — the previously stored fingerprint/last-changed timestamp are
   * left completely untouched (see check-deal-watch-page.ts: this status
   * is always returned BEFORE any snapshot write). Never treated as a
   * change, never aborts other watch targets — the caller (run-due-deal-watch-pages.ts)
   * simply moves on and this target is retried on its next due check.
   */
  | { status: "error"; watchUrl: string; reason: string };

/**
 * One product candidate discovered from a changed watch page — the
 * watcher's own counterpart to collector.ts's `ProductPreviewItem`, kept
 * intentionally smaller (only what deal-filter.ts/deal-judge.ts/
 * handoff.ts actually need).
 */
export interface WatchProductCandidate {
  externalProductId: string;
  title: string;
  productUrl: string;
  currentPrice: number | null;
  referencePrice: number | null;
  currency: string | null;
  availability: AvailabilityStatus | null;
  imageUrl: string | null;
  brand: string | null;
  /** The watch (deal/sale) page this candidate was discovered from — provenance only, never itself a claim that this IS a deal. */
  provenanceWatchUrl: string;
  /** Set only when a valid, price-observable NormalizedListing could be produced — mirrors collector.ts's own "monitored vs. ingestion-ready" split (extract.ts's core-model doc). */
  listing: NormalizedListing | null;
  /** Which price-extraction signals were present on this page — for the bounded "[price-extraction] no-current-price" debug sample (production-diagnosis follow-up Part 16), only meaningful when currentPrice is null. Optional so any test/caller constructing a WatchProductCandidate by hand without it keeps working (the diagnostic simply logs "not found" for every signal). */
  priceSignals?: PriceExtractionSignals;
  /** Which mechanism supplied currentPrice (Step 1 Part 3/4) — threaded verbatim from extraction into the AI DealVerifier's input. Optional/nullable so a hand-built candidate (tests) never needs it; null means "unknown provenance", never a claim about how the price was found. */
  currentPriceEvidence?: CurrentPriceEvidence | null;
  /** Which mechanism supplied referencePrice. Never PREVIOUS_OBSERVED_PRICE here — that value is only ever attached later, by the caller, when Path A (Cheapskit's own previously observed price) is the evidence actually used. */
  referencePriceEvidence?: ReferencePriceEvidence | null;
}

export const DEAL_JUDGE_VERDICTS = ["IGNORE", "WATCH", "STRONG_DEAL"] as const;
export type DealJudgeVerdictLabel = (typeof DEAL_JUDGE_VERDICTS)[number];

/** Step 1 Part 10 — which evidence path established this deal's reference price. Mirrors src/watcher/deal-filter.ts's DealEvidenceType exactly (kept as a separate literal union here, not imported, so this file's own DealJudge contract never depends on the watcher's internal filter module). */
export const DEAL_JUDGE_EVIDENCE_TYPES = ["OBSERVED_DROP", "RETAILER_REFERENCE"] as const;
export type DealJudgeEvidenceType = (typeof DEAL_JUDGE_EVIDENCE_TYPES)[number];

/** Step 1 Part 10 — why this candidate is being judged right now. */
export const DEAL_JUDGE_EVENT_TYPES = ["NEW_DEAL", "PRICE_DROP", "REACTIVATION"] as const;
export type DealJudgeEventType = (typeof DEAL_JUDGE_EVENT_TYPES)[number];

/**
 * What the AI judge (task item 6; extended Step 1 Part 10) is asked about
 * ONE already-filtered candidate. Every deal-truth fact here (price/
 * discount/savings) was already computed deterministically by
 * deal-filter.ts BEFORE this input is built — the judge only ever receives
 * numbers, never raw HTML or a price it has to derive itself (task item 7).
 *
 * `previousObservedPrice`/`retailerDisplayedDiscount`/`categoryIfKnown`/
 * `evidenceType`/`eventType` are Step 1 additions, all OPTIONAL so the
 * EXISTING no-op judge (deal-judge.ts) and every existing caller/test keep
 * working completely unchanged — this is a strictly additive extension of
 * the same interface (Part 3: "existing interface; connect a real DeepSeek
 * implementation now", never a competing new contract).
 */
export interface DealJudgeInput {
  product: {
    externalProductId: string;
    title: string;
    productUrl: string;
    brand: string | null;
    /** Best-effort category, when known — optional context only, never required for judging. */
    categoryIfKnown?: string | null;
  };
  currentPrice: number;
  referencePrice: number;
  discountPercent: number;
  savingsAmount: number;
  /** Cheapskit's own previously observed price for this listing, when one exists — null/omitted for a genuine first observation (cold start). */
  previousObservedPrice?: number | null;
  /** The retailer's own displayed "-NN%" badge on the deal hub, if any — a CLAIM, distinct from the deterministically computed `discountPercent`. */
  retailerDisplayedDiscount?: number | null;
  availability: AvailabilityStatus | null;
  retailer: { sourceId: string; marketplaceSlug: string; name: string };
  provenance: { watchPageUrl: string };
  /**
   * COMMERCIAL priority signal only (task item 8) — whether this listing
   * currently carries a usable affiliate URL. Never read by the
   * deterministic deal-truth filter (deal-filter.ts's CheapDealFilterInput
   * has no such field at all); a judge implementation MAY use it to weigh
   * merchandising priority (see src/deals/merchandising-priority.ts, reused
   * by run-deal-watch-check.ts), but must never use it to decide whether a
   * discount is real (Step 1 Part 27: affiliateAvailable=false must never
   * make a real deal fake).
   */
  affiliateAvailable: boolean;
  /** Which evidence path qualified this candidate — see src/watcher/deal-filter.ts's DealEvidenceType. */
  evidenceType?: DealJudgeEvidenceType;
  /** Why this candidate is being judged right now. */
  eventType?: DealJudgeEventType;
}

export interface DealJudgeVerdict {
  verdict: DealJudgeVerdictLabel;
  /** 0-100. */
  score: number;
  /** Short, human-readable, safe to log/display — never raw HTML or a stack trace. */
  reason: string;
}

/**
 * The AI-judge interface (task item 6) — implementations may be
 * synchronous (the deterministic default, deal-judge.ts) or asynchronous
 * (a future real AI provider), so `evaluate` is typed to allow either
 * without callers needing to know which.
 */
export interface DealJudge {
  evaluate(input: DealJudgeInput): Promise<DealJudgeVerdict> | DealJudgeVerdict;
}
