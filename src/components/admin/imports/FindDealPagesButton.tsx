"use client";

import { useActionState } from "react";

import { findDealPagesAction } from "@/lib/admin/retailers/scout-actions";
import { buildFindDealPagesInlineSummary } from "@/lib/admin/retailers/scout-summary";
import { IDLE_FIND_DEAL_PAGES_STATE } from "@/lib/admin/retailers/scout-types";

interface FindDealPagesButtonProps {
  sourceId: string;
  sourceName: string;
}

function pathOf(url: string): string {
  try {
    return new URL(url).pathname;
  } catch {
    return url;
  }
}

/**
 * Manually triggers src/ai/retailer-scout/run-retailer-scout.ts (Part D/L) —
 * asks DeepSeek to flag which already-discovered, non-product pages look
 * like genuine deal hubs, then auto-registers anything that ALSO clears the
 * existing deterministic assessDealWatchTarget gate.
 *
 * Renders a COMPACT summary (Part F) — at most 3 top WATCH results inline,
 * never the full WATCH/IGNORE dump a source with ~19 analyzed candidates
 * used to render (several screens tall in the Sources table). The full
 * list, including IGNORE entries for debugging, stays one click away
 * behind a native <details> disclosure ("View Scout Results", Part G) —
 * the smallest implementation that satisfies "full results available for
 * debugging" without a modal library or extra state management. Nothing
 * here is persisted server-side (Part H) — a page refresh clears the
 * result, same as every other action-state panel in this table.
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

      {state.status === "ok" ? (() => {
        const inline = buildFindDealPagesInlineSummary(state.summary);

        return (
          <div className="mt-1.5 max-w-64 space-y-1 text-[11px] text-ink-500">
            <p className="font-semibold text-ink-700">AI Retailer Scout ({state.summary.aiProvider})</p>
            <p>{inline.candidatesAnalyzed} analyzed</p>
            <p className="font-semibold text-save-700">{inline.registered} watch pages registered</p>

            {inline.topWatch.length > 0 ? (
              <div className="space-y-0.5">
                <p className="font-semibold text-ink-700">Top recommendations:</p>
                <ul className="space-y-0.5">
                  {inline.topWatch.map((verdict) => (
                    <li key={verdict.url} className="truncate text-save-700" title={verdict.url}>
                      ✓ {pathOf(verdict.url)} — {verdict.confidence}%
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            {inline.hasResults ? (
              <details className="pt-0.5">
                <summary className="cursor-pointer font-semibold text-brand-600 underline">View Scout Results</summary>
                <ul className="mt-1 space-y-1">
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
              </details>
            ) : null}
          </div>
        );
      })() : null}
    </div>
  );
}
