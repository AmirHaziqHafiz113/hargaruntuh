"use client";

import { useActionState, useState, useTransition } from "react";

import { GenerateSocialPostButton } from "@/components/admin/social/GenerateSocialPostButton";
import { analyzeCapturedShopeeLinkAction, analyzeShopeeLinkAction } from "@/lib/admin/shopee/actions";
import { IDLE_SHOPEE_INTAKE_STATE, type ShopeeIntakeActionState } from "@/lib/admin/shopee/types";
import { formatPrice } from "@/lib/format";
import type { AnalyzeShopeeLinkResult } from "@/shopee/types";

import { useShopeeCapture, type CapturedShopeeFacts, type ShopeeCaptureFailureReason } from "./useShopeeCapture";

type FailureStatus =
  | "INVALID_URL"
  | "NOT_SHOPEE"
  | "RESOLUTION_FAILED"
  | "NEEDS_PRODUCT_DATA"
  | "AI_UNAVAILABLE"
  | "CAPTURE_IDENTITY_MISMATCH"
  | "NO_PRODUCT_DISCOUNT"
  | "PRICE_BREAKDOWN_INCONSISTENT";

const FAILURE_MESSAGES: Record<FailureStatus, string> = {
  INVALID_URL: "That doesn't look like a valid URL.",
  NOT_SHOPEE: "That link does not resolve to a Shopee product page.",
  RESOLUTION_FAILED: "Could not resolve this link.",
  NEEDS_PRODUCT_DATA: "Could not read reliable product data from this page.",
  AI_UNAVAILABLE: "The AI Deal Judge is unavailable right now.",
  CAPTURE_IDENTITY_MISMATCH: "The captured page did not match this affiliate link's product.",
  NO_PRODUCT_DISCOUNT: "Shopee's Price Breakdown shows no genuine product discount — any savings shown are voucher-only.",
  PRICE_BREAKDOWN_INCONSISTENT: "Shopee's Price Breakdown popup numbers did not add up — nothing was analysed.",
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
  CAPTURE_INCOMPLETE: "Could not confidently read this product's price on that page — try again once it's fully loaded.",
  CAPTURE_IDENTITY_MISMATCH: "The Shopee tab didn't stay on the same product — re-open the link and try again.",
  CAPTURE_UNSUPPORTED_PAGE: "That doesn't look like a Shopee product page.",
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
    result.status === "CAPTURE_IDENTITY_MISMATCH" ||
    result.status === "NO_PRODUCT_DISCOUNT" ||
    result.status === "PRICE_BREAKDOWN_INCONSISTENT"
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
}: CaptureFromShopeeSectionProps) {
  const { state: captureState, startCapture, reset } = useShopeeCapture();
  const [analysisState, setAnalysisState] = useState<ShopeeIntakeActionState>(IDLE_SHOPEE_INTAKE_STATE);
  const [isPending, startTransition] = useTransition();

  function handleAnalyseCaptured(facts: CapturedShopeeFacts) {
    startTransition(async () => {
      const result = await analyzeCapturedShopeeLinkAction(affiliateUrl, facts);

      setAnalysisState(result);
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
  // re-validates/re-derives every one of these numbers itself server-side
  // (validate-price-breakdown.ts) before trusting any of it. When Shopee's
  // Price Breakdown popup was captured and looks readable (obtained
  // automatically — see useShopeeCapture.ts), it takes precedence over the
  // plain struck-through price for THIS preview too, so the admin isn't
  // shown a number the server is about to override.
  const breakdownOriginalPrice = toPreviewNumber(facts.priceBreakdown?.originalPrice);
  const breakdownProductDiscount = toPreviewNumber(facts.priceBreakdown?.productDiscount);
  const hasReadableBreakdown = breakdownOriginalPrice !== null && breakdownProductDiscount !== null && breakdownProductDiscount > 0;
  const effectiveCurrentPrice = hasReadableBreakdown ? breakdownOriginalPrice! - breakdownProductDiscount! : facts.currentPrice;
  const effectiveReferencePrice = hasReadableBreakdown ? breakdownOriginalPrice : facts.referencePrice;
  const productDiscountAmount = effectiveReferencePrice !== null ? effectiveReferencePrice - effectiveCurrentPrice : null;
  // The voucher-conditional price Shopee's own popup shows ("Estimated
  // Price") — display-only preview, never used to qualify the deal itself
  // (see validate-price-breakdown.ts's own doc: marketplaceBasePrice above
  // is the factual price, this is CONTEXT only).
  const voucherPricePreview = toPreviewNumber(facts.priceBreakdown?.estimatedPrice);

  return (
    <div className="space-y-3 rounded-xl border border-line bg-surface p-4">
      <p className="text-sm font-semibold text-ink-900">Captured from Shopee</p>
      <p className="text-sm font-semibold text-ink-900">{facts.title}</p>
      {hasReadableBreakdown ? <p className="text-xs text-ink-500">Using Shopee&apos;s Price Breakdown popup (preferred evidence).</p> : null}

      <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs text-ink-500">
        <dt>Product</dt>
        <dd className="truncate text-right text-ink-900">{facts.title}</dd>
        <dt>Original Price</dt>
        <dd className="text-right text-ink-900">{effectiveReferencePrice !== null ? formatPrice(effectiveReferencePrice) : "—"}</dd>
        <dt>Product Price</dt>
        <dd className="text-right text-ink-900">{formatPrice(effectiveCurrentPrice)}</dd>
        <dt>Product Discount</dt>
        <dd className="text-right text-ink-900">{productDiscountAmount !== null ? formatPrice(productDiscountAmount) : "—"}</dd>
        {voucherPricePreview !== null ? (
          <>
            <dt>Voucher Price</dt>
            <dd className="text-right text-ink-900">{formatPrice(voucherPricePreview)}</dd>
          </>
        ) : null}
        <dt>Availability</dt>
        <dd className="text-right text-ink-900">{facts.availability.replace(/_/g, " ")}</dd>
      </dl>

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

function ResultView({ result, affiliateUrl }: { result: AnalyzeShopeeLinkResult; affiliateUrl: string }) {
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
            <CaptureFromShopeeSection affiliateUrl={affiliateUrl} shopId={result.shopId} itemId={result.itemId} />
          </div>
        ) : null}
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
  // Displayed as three clearly separated sections (task Part B section 16):
  // SHOPEE PRICE (what the seller/marketplace claims), MALAYSIA MARKET
  // (independent evidence — only shown when the market-aware judge actually
  // found any, never fabricated), CHEAPSKIT VERDICT (the AI's judgment).
  const tone = result.status === "STRONG_DEAL" || result.status === "ALREADY_EXISTS" ? "success" : result.status === "IGNORE" ? "danger" : "warning";
  const market = result.marketBenchmark;

  return (
    <div className="space-y-4 rounded-xl border border-line bg-surface p-4">
      <p className="text-sm font-semibold text-ink-900">{result.facts.title}</p>

      <section className="space-y-1.5">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-500">Shopee Price</h3>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs text-ink-500">
          <dt>Original price</dt>
          <dd className="text-right text-ink-900">{result.facts.referencePrice !== null ? formatPrice(result.facts.referencePrice) : "—"}</dd>
          <dt>Product discount price</dt>
          <dd className="text-right text-ink-900">{result.facts.currentPrice !== null ? formatPrice(result.facts.currentPrice) : "—"}</dd>
          <dt>Savings</dt>
          <dd className="text-right text-ink-900">{formatPrice(result.savingsAmount)}</dd>
          <dt>Discount</dt>
          <dd className="text-right text-ink-900">{Math.round(result.discountPercent)}%</dd>
          {result.voucherPrice != null ? (
            <>
              <dt>With voucher (conditional)</dt>
              <dd className="text-right text-ink-900">{formatPrice(result.voucherPrice)}</dd>
            </>
          ) : null}
          {result.voucherSavings != null ? (
            <>
              <dt>Voucher savings (conditional)</dt>
              <dd className="text-right text-ink-900">{formatPrice(result.voucherSavings)}</dd>
            </>
          ) : null}
        </dl>
      </section>

      <section className="space-y-1.5 border-t border-line pt-3">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-500">Malaysia Market</h3>
        {market ? (
          <>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs text-ink-500">
              <dt>Official RRP</dt>
              <dd className="text-right text-ink-900">{market.officialRrp !== null ? formatPrice(market.officialRrp) : "—"}</dd>
              <dt>Typical market price</dt>
              <dd className="text-right text-ink-900">{market.medianMarketPrice !== null ? formatPrice(market.medianMarketPrice) : "—"}</dd>
              <dt>Lowest credible price</dt>
              <dd className="text-right text-ink-900">{market.lowestCrediblePrice !== null ? formatPrice(market.lowestCrediblePrice) : "—"}</dd>
              <dt>Sources</dt>
              <dd className="text-right text-ink-900">{market.observationCount}</dd>
              <dt>Confidence</dt>
              <dd className="text-right text-ink-900">{market.confidence}</dd>
            </dl>
            {market.observations.length > 0 ? (
              <ul className="space-y-1 text-xs text-ink-500">
                {market.observations.map((observation, index) => (
                  <li key={`${observation.url}-${index}`} className="flex items-center justify-between gap-2">
                    <a href={observation.url} target="_blank" rel="noreferrer" className="truncate text-brand-600 hover:underline">
                      {observation.merchant}
                    </a>
                    <span className="shrink-0 text-ink-900">
                      {formatPrice(observation.price)} · {new Date(observation.capturedAt).toLocaleDateString()}
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}
          </>
        ) : (
          <p className="text-xs text-ink-500">
            Not enough independent Malaysia price evidence was found for this product — the verdict below relies on Shopee&apos;s own evidence
            alone.
          </p>
        )}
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

      {state.status === "result" ? <ResultView result={state.result} affiliateUrl={affiliateUrl} /> : null}
    </div>
  );
}
