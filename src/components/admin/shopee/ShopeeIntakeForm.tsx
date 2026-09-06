"use client";

import { useActionState } from "react";

import { GenerateSocialPostButton } from "@/components/admin/social/GenerateSocialPostButton";
import { analyzeShopeeLinkAction } from "@/lib/admin/shopee/actions";
import { IDLE_SHOPEE_INTAKE_STATE, type ShopeeIntakeActionState } from "@/lib/admin/shopee/types";
import { formatPrice } from "@/lib/format";
import type { AnalyzeShopeeLinkResult } from "@/shopee/types";

const FAILURE_MESSAGES: Record<
  Extract<AnalyzeShopeeLinkResult, { status: "INVALID_URL" | "NOT_SHOPEE" | "RESOLUTION_FAILED" | "NEEDS_PRODUCT_DATA" | "AI_UNAVAILABLE" }>["status"],
  string
> = {
  INVALID_URL: "That doesn't look like a valid URL.",
  NOT_SHOPEE: "That link does not resolve to a Shopee product page.",
  RESOLUTION_FAILED: "Could not resolve this link.",
  NEEDS_PRODUCT_DATA: "Could not read reliable product data from this page.",
  AI_UNAVAILABLE: "The AI Deal Judge is unavailable right now.",
};

const NOT_A_DEAL_MESSAGES: Record<Extract<AnalyzeShopeeLinkResult, { status: "NOT_A_DEAL" }>["reason"], string> = {
  NO_CURRENT_PRICE: "No current price could be read for this product.",
  NO_REFERENCE_PRICE: "No reference/original price could be read for this product.",
  PRICE_NOT_LOWER: "The current price is not lower than the reference price.",
  BELOW_THRESHOLD: "The discount is too small to be worth publishing.",
  UNAVAILABLE: "This product is currently out of stock.",
};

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
function isFailureResult(result: AnalyzeShopeeLinkResult): result is Extract<
  AnalyzeShopeeLinkResult,
  { status: "INVALID_URL" | "NOT_SHOPEE" | "RESOLUTION_FAILED" | "NEEDS_PRODUCT_DATA" | "AI_UNAVAILABLE" }
> {
  return (
    result.status === "INVALID_URL" ||
    result.status === "NOT_SHOPEE" ||
    result.status === "RESOLUTION_FAILED" ||
    result.status === "NEEDS_PRODUCT_DATA" ||
    result.status === "AI_UNAVAILABLE"
  );
}

function ResultView({ result }: { result: AnalyzeShopeeLinkResult }) {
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
  const tone = result.status === "STRONG_DEAL" || result.status === "ALREADY_EXISTS" ? "success" : result.status === "IGNORE" ? "danger" : "warning";

  return (
    <div className="space-y-3 rounded-xl border border-line bg-surface p-4">
      <div className="flex items-center justify-between gap-2">
        <StatusBadge tone={tone}>{result.status.replace(/_/g, " ")}</StatusBadge>
        <span className="text-sm font-semibold text-ink-900">Score: {result.score}/100</span>
      </div>

      <p className="text-sm font-semibold text-ink-900">{result.facts.title}</p>
      <p className="text-sm text-ink-500">{result.verdictReason}</p>

      <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs text-ink-500">
        <dt>Current price</dt>
        <dd className="text-right text-ink-900">{result.facts.currentPrice !== null ? formatPrice(result.facts.currentPrice) : "—"}</dd>
        <dt>Reference price</dt>
        <dd className="text-right text-ink-900">{result.facts.referencePrice !== null ? formatPrice(result.facts.referencePrice) : "—"}</dd>
        <dt>Savings</dt>
        <dd className="text-right text-ink-900">{formatPrice(result.savingsAmount)}</dd>
        <dt>Discount</dt>
        <dd className="text-right text-ink-900">{Math.round(result.discountPercent)}%</dd>
        <dt>Marketplace</dt>
        <dd className="text-right text-ink-900">Shopee</dd>
      </dl>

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

      {state.status === "result" ? <ResultView result={state.result} /> : null}
    </div>
  );
}
