"use client";

import { useActionState, useState, useTransition } from "react";

import { GenerateSocialPostButton } from "@/components/admin/social/GenerateSocialPostButton";
import { analyzeCapturedShopeeLinkAction, analyzeShopeeLinkAction } from "@/lib/admin/shopee/actions";
import { IDLE_SHOPEE_INTAKE_STATE, type ShopeeIntakeActionState } from "@/lib/admin/shopee/types";
import { formatPrice } from "@/lib/format";
import type { AnalyzeShopeeLinkResult } from "@/shopee/types";

import { extractCapturedResult, selectDisplayResult } from "./select-display-result";
import { useShopeeCapture, type CapturedShopeeFacts, type ShopeeCaptureFailureReason } from "./useShopeeCapture";

type FailureStatus =
  | "INVALID_URL"
  | "NOT_SHOPEE"
  | "RESOLUTION_FAILED"
  | "NEEDS_PRODUCT_DATA"
  | "AI_UNAVAILABLE"
  | "CAPTURE_IDENTITY_MISMATCH";

const FAILURE_MESSAGES: Record<FailureStatus, string> = {
  INVALID_URL: "That doesn't look like a valid URL.",
  NOT_SHOPEE: "That link does not resolve to a Shopee product page.",
  RESOLUTION_FAILED: "Could not resolve this link.",
  NEEDS_PRODUCT_DATA: "Could not read reliable product data from this page.",
  AI_UNAVAILABLE: "The AI Deal Judge is unavailable right now.",
  CAPTURE_IDENTITY_MISMATCH: "The captured page did not match this affiliate link's product.",
};

const NOT_A_DEAL_MESSAGES: Record<Extract<AnalyzeShopeeLinkResult, { status: "NOT_A_DEAL" }>["reason"], string> = {
  NO_CURRENT_PRICE: "No current price could be read for this product.",
  NO_REFERENCE_PRICE: "No reference/original price could be read for this product.",
  PRICE_NOT_LOWER: "The current price is not lower than the reference price.",
  BELOW_THRESHOLD: "The discount is too small to be worth publishing.",
  UNAVAILABLE: "This product is currently out of stock.",
};

const CAPTURE_FAILURE_MESSAGES: Record<ShopeeCaptureFailureReason, string> = {
  CAPTURE_EXTENSION_NOT_FOUND: "Cheapskit Shopee Capture extension is not installed or enabled.",
  CAPTURE_TIMEOUT: "Capture timed out waiting for the Shopee page to load.",
  CAPTURE_INCOMPLETE: "Could not confidently read this product's price within the capture deadline — try again once the page is fully loaded.",
  CAPTURE_IDENTITY_MISMATCH: "The Shopee tab didn't stay on the same product — re-open the link and try again.",
  CAPTURE_UNSUPPORTED_PAGE: "That doesn't look like a Shopee product page.",
  CAPTURE_LOGIN_REQUIRED: "Shopee showed a login/verification page — sign in manually in that tab, then try again.",
};

/** Best-effort numeric coercion for DISPLAY-ONLY previews of untrusted extension-captured values — never used for anything that reaches the server. */
function toPreviewNumber(value: unknown): number | null {
  const num = typeof value === "number" ? value : Number(value);

  return Number.isFinite(num) ? num : null;
}

function StatusBadge({ tone, children }: { tone: "success" | "warning" | "danger" | "neutral"; children: React.ReactNode }) {
  const toneClass = {
    success: "bg-save-50 text-save-700",
    warning: "bg-amber-50 text-amber-700",
    danger: "bg-danger-50 text-danger-600",
    neutral: "bg-surface-subtle text-ink-500",
  }[tone];

  return <span className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-semibold ${toneClass}`}>{children}</span>;
}

/**
 * An explicit type predicate, not an inline `||` chain of equality checks —
 * TypeScript's control-flow narrowing does not eliminate a union member
 * whose discriminant is itself a multi-literal union via a chained `||`
 * (a known limitation: https://github.com/microsoft/TypeScript/issues/33912),
 * so without this helper every read of `result.facts`/`result.score` below
 * would still see `ShopeeAnalysisFailure` in the type.
 */
function isFailureResult(result: AnalyzeShopeeLinkResult): result is Extract<AnalyzeShopeeLinkResult, { status: FailureStatus }> {
  return (
    result.status === "INVALID_URL" ||
    result.status === "NOT_SHOPEE" ||
    result.status === "RESOLUTION_FAILED" ||
    result.status === "NEEDS_PRODUCT_DATA" ||
    result.status === "AI_UNAVAILABLE" ||
    result.status === "CAPTURE_IDENTITY_MISMATCH"
  );
}

interface CaptureFromShopeeSectionProps {
  affiliateUrl: string;
  /**
   * `null` for DISCOVER_IDENTITY_CAPTURE (task: BROWSER_RESOLUTION_REQUIRED)
   * — the server could not resolve product identity from its own redirect,
   * so the extension discovers shopId/itemId from wherever Shopee's own
   * browser/SPA flow settles instead. Non-null is the existing
   * VERIFIED_IDENTITY_CAPTURE behaviour.
   */
  shopId: string | null;
  itemId: string | null;
  /** Tailors the idle-phase description to why browser capture is being offered here — defaults to the NEEDS_PRODUCT_DATA wording. */
  idleMessage?: string;
  /**
   * Notifies the parent once a browser-captured analysis produces a real
   * result — the parent then displays THAT as the current, authoritative
   * result instead of the stale outer failure banner (NEEDS_PRODUCT_DATA /
   * BROWSER_RESOLUTION_REQUIRED) that offered this capture bridge in the
   * first place. Optional so this component still works standalone.
   */
  onCaptured?: (result: AnalyzeShopeeLinkResult) => void;
}

/**
 * The "Capture from Shopee" browser-capture bridge (task section 2/10) —
 * shown under a NEEDS_PRODUCT_DATA result (known identity,
 * VERIFIED_IDENTITY_CAPTURE) or a BROWSER_RESOLUTION_REQUIRED result
 * (identity unknown, DISCOVER_IDENTITY_CAPTURE — the extension discovers
 * it from Shopee's own browser/SPA flow). Owns its own capture state
 * (useShopeeCapture) and, once facts are captured, its own review +
 * "Analyse Captured Deal" submission — kept separate from the main
 * ShopeeIntakeForm state so re-analysing the same link doesn't need to
 * reset an unrelated capture in progress.
 */
function CaptureFromShopeeSection({
  affiliateUrl,
  shopId,
  itemId,
  idleMessage = "Shopee does not expose enough product information to Cheapskit's server.",
  onCaptured,
}: CaptureFromShopeeSectionProps) {
  const { state: captureState, startCapture, reset } = useShopeeCapture();
  const [analysisState, setAnalysisState] = useState<ShopeeIntakeActionState>(IDLE_SHOPEE_INTAKE_STATE);
  const [isPending, startTransition] = useTransition();

  function handleAnalyseCaptured(facts: CapturedShopeeFacts) {
    startTransition(async () => {
      const result = await analyzeCapturedShopeeLinkAction(affiliateUrl, facts);

      setAnalysisState(result);

      const captured = extractCapturedResult(result);

      if (captured) {
        onCaptured?.(captured);
      }
    });
  }

  if (analysisState.status === "result") {
    return <ResultView result={analysisState.result} affiliateUrl={affiliateUrl} />;
  }

  if (captureState.phase === "idle") {
    return (
      <div className="space-y-2 rounded-xl border border-line bg-surface p-4">
        <p className="text-sm text-ink-700">{idleMessage}</p>
        <button
          type="button"
          onClick={() => startCapture(affiliateUrl, shopId, itemId)}
          className="inline-flex h-9 items-center justify-center rounded-lg bg-brand-500 px-4 text-sm font-semibold text-white hover:bg-brand-600"
        >
          Capture from Shopee
        </button>
        <p className="text-xs text-ink-500">Opens the product in your browser and captures the price shown on the page.</p>
      </div>
    );
  }

  if (captureState.phase === "waiting") {
    return (
      <div className="space-y-2 rounded-xl border border-line bg-surface p-4">
        <p className="text-sm text-ink-700">Opening Shopee in a new tab and waiting for the capture&hellip;</p>
      </div>
    );
  }

  if (captureState.phase === "failed") {
    return (
      <div className="space-y-2 rounded-xl border border-line bg-surface p-4">
        <StatusBadge tone="danger">{captureState.reason.replace(/_/g, " ")}</StatusBadge>
        <p className="text-sm text-ink-700">{CAPTURE_FAILURE_MESSAGES[captureState.reason]}</p>
        <button
          type="button"
          onClick={reset}
          className="inline-flex h-9 items-center justify-center rounded-lg border border-line px-4 text-sm font-semibold text-ink-700 hover:border-brand-300 hover:text-brand-600"
        >
          Try again
        </button>
      </div>
    );
  }

  // captureState.phase === "captured"
  const { facts } = captureState;
  // DISPLAY-ONLY client-side preview — analyzeCapturedShopeeLinkAction
  // re-validates/re-derives every one of these numbers itself server-side.
  // `currentPrice` is ALWAYS the plain captured Shopee price (task: "STOP
  // trying to make Shopee's Product Discount / Original Price popup a
  // required source of truth") — a captured Price Breakdown popup, when
  // present, only ever contributes the SECONDARY "Shopee-listed reference"
  // (Original Price / Product Discount), never overrides the price itself.
  const breakdownOriginalPrice = toPreviewNumber(facts.priceBreakdown?.originalPrice);
  const breakdownProductDiscount = toPreviewNumber(facts.priceBreakdown?.productDiscount);
  const hasReadableBreakdown = breakdownOriginalPrice !== null && breakdownProductDiscount !== null && breakdownProductDiscount > 0;
  const sellerOriginalPricePreview = hasReadableBreakdown ? breakdownOriginalPrice : facts.referencePrice;
  const sellerProductDiscountPreview = hasReadableBreakdown
    ? breakdownProductDiscount
    : sellerOriginalPricePreview !== null
      ? sellerOriginalPricePreview - facts.currentPrice
      : null;
  // The voucher-conditional price Shopee's own popup shows ("Estimated
  // Price") — display-only preview, never used to qualify the deal itself.
  const voucherPricePreview = toPreviewNumber(facts.priceBreakdown?.estimatedPrice);

  return (
    <div className="space-y-3 rounded-xl border border-line bg-surface p-4">
      <p className="text-sm font-semibold text-ink-900">Captured from Shopee</p>
      <p className="text-sm font-semibold text-ink-900">{facts.title}</p>

      <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs text-ink-500">
        <dt>Product</dt>
        <dd className="truncate text-right text-ink-900">{facts.title}</dd>
        <dt>Price</dt>
        <dd className="text-right text-ink-900">{formatPrice(facts.currentPrice)}</dd>
        {facts.priceQualifier === "AFTER_VOUCHER" ? (
          <>
            <dt>Price condition</dt>
            <dd className="text-right text-ink-900">With applicable voucher</dd>
          </>
        ) : null}
        <dt>Availability</dt>
        <dd className="text-right text-ink-900">{facts.availability.replace(/_/g, " ")}</dd>
      </dl>

      {sellerOriginalPricePreview !== null ? (
        <div className="space-y-1 border-t border-line pt-2">
          <p className="text-xs font-medium text-ink-500">Shopee-listed reference (secondary)</p>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs text-ink-500">
            <dt>Original Price</dt>
            <dd className="text-right text-ink-900">{formatPrice(sellerOriginalPricePreview)}</dd>
            {sellerProductDiscountPreview !== null ? (
              <>
                <dt>Product Discount</dt>
                <dd className="text-right text-ink-900">{formatPrice(sellerProductDiscountPreview)}</dd>
              </>
            ) : null}
            {voucherPricePreview !== null ? (
              <>
                <dt>Voucher Price</dt>
                <dd className="text-right text-ink-900">{formatPrice(voucherPricePreview)}</dd>
              </>
            ) : null}
          </dl>
        </div>
      ) : null}

      {facts.imageUrl ? (
        // eslint-disable-next-line @next/next/no-img-element -- admin-only review thumbnail from an arbitrary, unconfigured Shopee CDN host; next/image would require a remotePatterns config change out of scope here.
        <img src={facts.imageUrl} alt="" className="h-20 w-20 rounded-lg border border-line object-cover" />
      ) : null}

      {analysisState.status === "error" ? <p className="text-sm text-danger-600">{analysisState.message}</p> : null}

      <div className="flex justify-end gap-2 pt-1">
        <button
          type="button"
          onClick={reset}
          className="inline-flex h-9 items-center justify-center rounded-lg border border-line px-4 text-sm font-semibold text-ink-700 hover:border-brand-300 hover:text-brand-600"
        >
          Cancel
        </button>
        <button
          type="button"
          disabled={isPending}
          onClick={() => handleAnalyseCaptured(facts)}
          className="inline-flex h-9 items-center justify-center rounded-lg bg-brand-500 px-4 text-sm font-semibold text-white hover:bg-brand-600 disabled:opacity-50"
        >
          {isPending ? "Analysing..." : "Analyse Captured Deal"}
        </button>
      </div>
    </div>
  );
}

function ResultView({
  result,
  affiliateUrl,
  onCaptured,
}: {
  result: AnalyzeShopeeLinkResult;
  affiliateUrl: string;
  onCaptured?: (result: AnalyzeShopeeLinkResult) => void;
}) {
  if (result.status === "BROWSER_RESOLUTION_REQUIRED") {
    // NOT an error (task: "Do not show the scary red RESOLUTION_FAILED
    // state for this normal case") — a real, recognised Shopee page simply
    // exposed no product identity over its server redirect (e.g. a
    // category/landing page carrying only affiliate-attribution query
    // state). Recoverable via DISCOVER_IDENTITY_CAPTURE: the extension
    // opens the ORIGINAL affiliate URL and discovers identity from
    // wherever Shopee's own browser/SPA flow actually settles.
    return (
      <div className="space-y-2 rounded-xl border border-line bg-surface p-4">
        <StatusBadge tone="neutral">Needs Browser Capture</StatusBadge>
        <p className="text-sm text-ink-700">
          Shopee&apos;s server redirect did not expose the product identity. Cheapskit can resolve it from the product page in your browser.
        </p>
        <div className="border-t border-line pt-3">
          <CaptureFromShopeeSection
            affiliateUrl={affiliateUrl}
            shopId={null}
            itemId={null}
            idleMessage="Shopee's server redirect did not expose the product identity."
            onCaptured={onCaptured}
          />
        </div>
      </div>
    );
  }

  if (isFailureResult(result)) {
    return (
      <div className="space-y-2 rounded-xl border border-line bg-surface p-4">
        <StatusBadge tone="danger">{result.status.replace(/_/g, " ")}</StatusBadge>
        <p className="text-sm text-ink-700">{result.reason || FAILURE_MESSAGES[result.status]}</p>
        {result.diagnostic ? (
          <dl className="grid grid-cols-2 gap-x-4 gap-y-1 border-t border-line pt-2 text-xs text-ink-500">
            <dt>Resolved host</dt>
            <dd className="text-right text-ink-900">{result.diagnostic.resolvedHost}</dd>
            <dt>Resolved path</dt>
            <dd className="truncate text-right text-ink-900">{result.diagnostic.resolvedPathPattern}</dd>
            <dt>Query keys seen</dt>
            <dd className="text-right text-ink-900">
              {result.diagnostic.availableQueryKeys.length > 0 ? result.diagnostic.availableQueryKeys.join(", ") : "none"}
            </dd>
          </dl>
        ) : null}
        {result.status === "NEEDS_PRODUCT_DATA" && result.shopId && result.itemId ? (
          <div className="border-t border-line pt-3">
            <CaptureFromShopeeSection affiliateUrl={affiliateUrl} shopId={result.shopId} itemId={result.itemId} onCaptured={onCaptured} />
          </div>
        ) : null}
      </div>
    );
  }

  if (result.status === "MARKET_BENCHMARK_UNAVAILABLE") {
    // A DATA GAP, not a bad deal (task: "Do not reject a product merely
    // because Cheapskit lacks data") — Shopee's own capture succeeded
    // fine; Cheapskit simply has no retail comparison for this product
    // yet. Deliberately NOT the "Not a deal" warning tone below, and
    // deliberately NOT worded as a Shopee capture problem.
    return (
      <div className="space-y-2 rounded-xl border border-line bg-surface p-4">
        <StatusBadge tone="neutral">Market Benchmark Unavailable</StatusBadge>
        <p className="text-sm font-semibold text-ink-900">{result.facts.title}</p>
        <p className="text-sm text-ink-500">No credible Malaysian retail comparison was found for this product yet.</p>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs text-ink-500">
          <dt>Shopee Price</dt>
          <dd className="text-right text-ink-900">{result.facts.currentPrice !== null ? formatPrice(result.facts.currentPrice) : "—"}</dd>
          <dt>Malaysia Retail Benchmark</dt>
          <dd className="text-right text-ink-900">Not available</dd>
        </dl>
      </div>
    );
  }

  if (result.status === "NOT_A_DEAL") {
    return (
      <div className="space-y-2 rounded-xl border border-line bg-surface p-4">
        <StatusBadge tone="warning">Not a deal</StatusBadge>
        <p className="text-sm font-semibold text-ink-900">{result.facts.title}</p>
        <p className="text-sm text-ink-500">{NOT_A_DEAL_MESSAGES[result.reason]}</p>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs text-ink-500">
          <dt>Current price</dt>
          <dd className="text-right text-ink-900">{result.facts.currentPrice !== null ? formatPrice(result.facts.currentPrice) : "—"}</dd>
          <dt>Reference price</dt>
          <dd className="text-right text-ink-900">{result.facts.referencePrice !== null ? formatPrice(result.facts.referencePrice) : "—"}</dd>
        </dl>
      </div>
    );
  }

  // IGNORE / WATCH / STRONG_DEAL / ALREADY_EXISTS — every one of these
  // reached the AI Deal Judge (or, for ALREADY_EXISTS, already has one).
  // Displayed as four clearly separated sections (task section 12):
  // SHOPEE OFFER (the price actually being compared, PRIMARY), MALAYSIA
  // RETAIL COMPARISON (independent evidence — only shown when found, never
  // fabricated), REAL SAVING (the primary metric, vs the retail median —
  // never Shopee's own claimed discount), CHEAPSKIT VERDICT (the AI's
  // judgment). Shopee's own "Original Price"/"Product Discount" are shown
  // only as a clearly-labelled SECONDARY "Shopee-listed reference" (task
  // section 14) — optional metadata, never the headline number.
  const tone = result.status === "STRONG_DEAL" || result.status === "ALREADY_EXISTS" ? "success" : result.status === "IGNORE" ? "danger" : "warning";
  const market = result.marketBenchmark;
  const comparison = result.comparison;
  const isRetailBenchmarked = result.evidenceType === "MALAYSIA_RETAIL_BENCHMARK";
  const retailPriceLabel = market?.confidence === "LOW" ? "Limited retail evidence" : "Typical retail price";

  return (
    <div className="space-y-4 rounded-xl border border-line bg-surface p-4">
      <p className="text-sm font-semibold text-ink-900">{result.facts.title}</p>

      <section className="space-y-1.5">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-500">Shopee Offer</h3>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs text-ink-500">
          <dt>Price</dt>
          <dd className="text-right text-ink-900">{result.facts.currentPrice !== null ? formatPrice(result.facts.currentPrice) : "—"}</dd>
          {result.facts.priceQualifier === "AFTER_VOUCHER" ? (
            <>
              <dt>Price condition</dt>
              <dd className="text-right text-ink-900">With applicable voucher</dd>
            </>
          ) : null}
        </dl>

        {result.sellerOriginalPrice != null ? (
          <div className="space-y-1 border-t border-line pt-2">
            <p className="text-xs font-medium text-ink-500">Shopee-listed reference (secondary)</p>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs text-ink-500">
              <dt>Original Price</dt>
              <dd className="text-right text-ink-900">{formatPrice(result.sellerOriginalPrice)}</dd>
              {result.sellerProductDiscount != null ? (
                <>
                  <dt>Product Discount</dt>
                  <dd className="text-right text-ink-900">{formatPrice(result.sellerProductDiscount)}</dd>
                </>
              ) : null}
              {result.voucherPrice != null ? (
                <>
                  <dt>With voucher (conditional)</dt>
                  <dd className="text-right text-ink-900">{formatPrice(result.voucherPrice)}</dd>
                </>
              ) : null}
            </dl>
          </div>
        ) : null}
      </section>

      <section className="space-y-1.5 border-t border-line pt-3">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-500">Malaysia Retail Comparison</h3>
        {market ? (
          <>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs text-ink-500">
              {market.officialRrp !== null ? (
                <>
                  <dt>Official RRP</dt>
                  <dd className="text-right text-ink-900">
                    {formatPrice(market.officialRrp)}
                    {market.officialRrpUrl ? (
                      <>
                        {" "}
                        <a href={market.officialRrpUrl} target="_blank" rel="noreferrer" className="text-brand-600 hover:underline">
                          View source
                        </a>
                      </>
                    ) : null}
                  </dd>
                </>
              ) : null}
              <dt>{retailPriceLabel}</dt>
              <dd className="text-right text-ink-900">{market.medianRetailPrice !== null ? formatPrice(market.medianRetailPrice) : "—"}</dd>
              <dt>Lowest retail price</dt>
              <dd className="text-right text-ink-900">{market.lowestRetailPrice !== null ? formatPrice(market.lowestRetailPrice) : "—"}</dd>
              <dt>Retail sources</dt>
              <dd className="text-right text-ink-900">{market.retailerCount}</dd>
              <dt>Confidence</dt>
              <dd className="text-right text-ink-900">{market.confidence.replace(/_/g, " ")}</dd>
            </dl>
            {market.observations.length > 0 ? (
              <ul className="space-y-1 text-xs text-ink-500">
                {market.observations.map((observation, index) => (
                  <li key={`${observation.url}-${index}`} className="flex items-center justify-between gap-2">
                    <span className="truncate">{observation.merchantName}</span>
                    <span className="shrink-0 text-ink-900">
                      {formatPrice(observation.price)} ·{" "}
                      <a href={observation.url} target="_blank" rel="noreferrer" className="text-brand-600 hover:underline">
                        View
                      </a>{" "}
                      · {new Date(observation.observedAt).toLocaleDateString()}
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}
          </>
        ) : (
          <p className="text-xs text-ink-500">
            Not enough independent Malaysia retail evidence was found for this product — the verdict below relies on Shopee&apos;s own evidence
            alone.
          </p>
        )}
      </section>

      <section className="space-y-1.5 border-t border-line pt-3">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-500">{isRetailBenchmarked ? "Real Saving" : "Savings"}</h3>
        <p className="text-lg font-semibold text-ink-900">{formatPrice(result.savingsAmount)}</p>
        <p className="text-xs text-ink-500">
          {Math.round(result.discountPercent)}% cheaper than {isRetailBenchmarked ? retailPriceLabel.toLowerCase() : "Shopee's own listed reference"}
        </p>
        {comparison?.vsRrpDiscountPercent != null ? (
          <p className="text-xs text-ink-500">{Math.round(comparison.vsRrpDiscountPercent)}% cheaper vs Official RRP</p>
        ) : null}
        {comparison?.vsLowestRetailSavings != null && comparison.vsLowestRetailSavings > 0 ? (
          <p className="text-xs text-ink-500">
            Still {formatPrice(comparison.vsLowestRetailSavings)} cheaper than the lowest credible Malaysian retailer found.
          </p>
        ) : null}
      </section>

      <section className="space-y-1.5 border-t border-line pt-3">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-500">Cheapskit Verdict</h3>
        <div className="flex items-center justify-between gap-2">
          <StatusBadge tone={tone}>{result.status.replace(/_/g, " ")}</StatusBadge>
          <span className="text-sm font-semibold text-ink-900">Score: {result.score}/100</span>
        </div>
        <p className="text-sm text-ink-500">{result.verdictReason}</p>
      </section>

      {(result.status === "STRONG_DEAL" || result.status === "ALREADY_EXISTS") && result.dealId ? (
        <div className="border-t border-line pt-3">
          <p className="mb-2 text-xs text-ink-500">
            {result.status === "ALREADY_EXISTS"
              ? "This deal is already live in Deals Worth Publishing."
              : "Added to Admin → Deals Worth Publishing."}
          </p>
          <GenerateSocialPostButton dealId={result.dealId} />
        </div>
      ) : null}
    </div>
  );
}

export function ShopeeIntakeForm() {
  const [affiliateUrl, setAffiliateUrl] = useState("");
  const [state, formAction, isPending] = useActionState<ShopeeIntakeActionState, FormData>(analyzeShopeeLinkAction, IDLE_SHOPEE_INTAKE_STATE);
  // Once the "Capture from Shopee" bridge (nested inside a NEEDS_PRODUCT_DATA
  // or BROWSER_RESOLUTION_REQUIRED result below) produces a real analysis,
  // THAT becomes the current, authoritative result — replacing the stale
  // outer failure banner that offered the capture bridge in the first place,
  // rather than rendering both at once.
  const [capturedResult, setCapturedResult] = useState<AnalyzeShopeeLinkResult | null>(null);

  // A fresh top-level submission supersedes any earlier captured result —
  // cleared the moment a new "Analyse Deal" run starts, before its own
  // result arrives. Adjusted DURING render (React's documented pattern for
  // resetting state when a value changes — react.dev "You Might Not Need an
  // Effect") rather than in a useEffect, so it takes effect in the same
  // render pass instead of triggering an extra cascading render.
  const [wasPending, setWasPending] = useState(isPending);

  if (isPending !== wasPending) {
    setWasPending(isPending);

    if (isPending) {
      setCapturedResult(null);
    }
  }

  const displayResult = selectDisplayResult(state, capturedResult);

  return (
    <div className="space-y-4">
      <form action={formAction} className="space-y-3 rounded-xl border border-line bg-surface p-4">
        <div>
          <label htmlFor="shopee-affiliate-url" className="mb-1 block text-xs font-medium text-ink-500">
            Shopee Affiliate Link
          </label>
          <input
            id="shopee-affiliate-url"
            name="affiliateUrl"
            type="url"
            required
            maxLength={2048}
            value={affiliateUrl}
            onChange={(event) => setAffiliateUrl(event.target.value)}
            placeholder="https://shopee.com.my/product-i.123.456?..."
            className="h-10 w-full rounded-lg border border-line bg-surface px-3 text-sm text-ink-900"
          />
        </div>

        {state.status === "error" ? <p className="text-sm text-danger-600">{state.message}</p> : null}

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={isPending}
            className="inline-flex h-10 items-center justify-center rounded-lg bg-brand-500 px-4 text-sm font-semibold text-white hover:bg-brand-600 disabled:opacity-50"
          >
            {isPending ? "Analysing..." : "Analyse Deal"}
          </button>
        </div>
      </form>

      {displayResult ? <ResultView result={displayResult} affiliateUrl={affiliateUrl} onCaptured={setCapturedResult} /> : null}
    </div>
  );
}
