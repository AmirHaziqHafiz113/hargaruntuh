"use client";

import { useActionState } from "react";

import { findDealPagesAction } from "@/lib/admin/retailers/scout-actions";
import { IDLE_FIND_DEAL_PAGES_STATE } from "@/lib/admin/retailers/scout-types";

interface FindDealPagesButtonProps {
  sourceId: string;
  sourceName: string;
}

/**
 * Manually triggers src/ai/retailer-scout/run-retailer-scout.ts (Part D/L) —
 * asks DeepSeek to flag which already-discovered, non-product pages look
 * like genuine deal hubs, then auto-registers anything that ALSO clears the
 * existing deterministic assessDealWatchTarget gate. Same shape as
 * DiscoverSiteButton (confirm, disable while pending, render the action's
 * own typed result) — never shows a raw error, only what the action
 * returns.
 */
export function FindDealPagesButton({ sourceId, sourceName }: FindDealPagesButtonProps) {
  const boundAction = findDealPagesAction.bind(null, sourceId);
  const [state, formAction, isPending] = useActionState(boundAction, IDLE_FIND_DEAL_PAGES_STATE);

  return (
    <div className="mt-1.5">
      <form
        action={formAction}
        onSubmit={(event) => {
          if (
            !window.confirm(
              `Ask AI Retailer Scout (DeepSeek) to analyze already-discovered pages for "${sourceName}" and flag genuine deal hubs? Qualifying pages are registered automatically as watch targets.`
            )
          ) {
            event.preventDefault();
          }
        }}
      >
        <button
          type="submit"
          disabled={isPending}
          className="inline-flex h-8 items-center justify-center rounded-lg border border-brand-300 px-3 text-xs font-semibold whitespace-nowrap text-brand-700 hover:bg-brand-50 disabled:opacity-50"
        >
          {isPending ? "Scouting..." : "Find Deal Pages"}
        </button>
      </form>

      {state.status === "error" ? <p className="mt-1 max-w-64 text-[11px] text-danger-600">{state.message}</p> : null}

      {state.status === "ok" ? (
        <div className="mt-1.5 max-w-64 space-y-1.5 text-[11px] text-ink-500">
          <p className="font-semibold text-ink-700">
            AI Retailer Scout ({state.summary.aiProvider})
          </p>
          <p>{state.summary.candidatesAnalyzed} candidate pages analyzed</p>

          <ul className="space-y-1">
            {state.summary.verdicts.map((verdict) => (
              <li key={verdict.url} className="border-l-2 border-line pl-1.5">
                <p className={verdict.verdict === "WATCH" ? "font-semibold text-save-700" : "font-semibold text-ink-400"}>
                  {verdict.verdict === "WATCH" ? "✓" : "✗"} {verdict.verdict} — {verdict.confidence}%
                </p>
                <p className="truncate text-ink-400" title={verdict.url}>
                  {verdict.url}
                </p>
                <p className="italic text-ink-400">&ldquo;{verdict.reason}&rdquo;</p>
              </li>
            ))}
          </ul>

          <p className="font-semibold text-save-700">Registered automatically: {state.summary.registered}</p>
          <p>Failed final qualification: {state.summary.failedFinalQualification}</p>
        </div>
      ) : null}
    </div>
  );
}
