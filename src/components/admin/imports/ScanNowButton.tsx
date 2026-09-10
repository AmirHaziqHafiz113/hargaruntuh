"use client";

import { useActionState } from "react";

import { NEEDS_ATTENTION_EXPLANATION } from "@/lib/admin/imports/retailer-status";
import { scanRetailerForDealsAction } from "@/lib/admin/retailers/scan-actions";
import { buildScanInlineSummary } from "@/lib/admin/retailers/scan-summary";
import { IDLE_SCAN_RETAILER_STATE } from "@/lib/admin/retailers/scan-types";

interface ScanNowButtonProps {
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
 * The ONE normal scan action (Step 0 Part 3) — replaces the old separate
 * "Discover Site" + "Find Deal Pages" buttons with a single orchestrated
 * rescan/repair action (scanRetailerForDealsAction ->
 * scanRetailerForDeals: discovery -> Scout -> deterministic qualification
 * -> registration). Compact result rendering (Part 20): at most 3 WATCH
 * results inline, full WATCH/IGNORE list behind "View Details" — never a
 * giant AI result dump in the normal Sources row.
 */
export function ScanNowButton({ sourceId, sourceName }: ScanNowButtonProps) {
  const boundAction = scanRetailerForDealsAction.bind(null, sourceId);
  const [state, formAction, isPending] = useActionState(boundAction, IDLE_SCAN_RETAILER_STATE);

  return (
    <div>
      <form
        action={formAction}
        onSubmit={(event) => {
          if (!window.confirm(`Scan "${sourceName}" for deal pages now? This re-discovers pages and re-runs AI Retailer Scout.`)) {
            event.preventDefault();
          }
        }}
      >
        <button
          type="submit"
          disabled={isPending}
          className="inline-flex h-8 items-center justify-center rounded-lg border border-brand-300 px-3 text-xs font-semibold whitespace-nowrap text-brand-700 hover:bg-brand-50 disabled:opacity-50"
        >
          {isPending ? "Scanning..." : "Scan Now"}
        </button>
      </form>

      {state.status === "error" ? <p className="mt-1 max-w-56 text-[11px] text-danger-600">{state.message}</p> : null}

      {state.status === "ai_unavailable" ? (
        <p className="mt-1 max-w-56 text-[11px] text-amber-700">{state.message}</p>
      ) : null}

      {state.status === "ok" ? (() => {
        const inline = buildScanInlineSummary(state.summary);

        return (
          <div className="mt-1.5 max-w-56 space-y-1 text-[11px] text-ink-500">
            <p className="font-semibold text-ink-700">Scan complete</p>
            <p>{inline.pagesDiscovered} pages discovered</p>
            <p>{inline.candidatesAnalyzed} pages analyzed</p>
            <p className={inline.dealPagesRegistered > 0 ? "font-semibold text-save-700" : "font-semibold text-ink-700"}>
              {inline.dealPagesRegistered} deal pages registered
            </p>
            {inline.candidatesDeferred > 0 ? <p>{inline.candidatesDeferred} candidates deferred to next Scan Now</p> : null}

            {/* Never a silent no-op (task: "Scan Now must never silently no-op") — a scan that genuinely found nothing usable says so explicitly, right here, the moment it happens, rather than leaving the admin to infer it from an unchanged row. */}
            {inline.dealPagesRegistered === 0 ? <p className="text-amber-700">{NEEDS_ATTENTION_EXPLANATION}</p> : null}

            {inline.topWatch.length > 0 ? (
              <div className="space-y-0.5">
                <p className="font-semibold text-ink-700">Top deal pages:</p>
                <ul className="space-y-0.5">
                  {inline.topWatch.map((verdict) => (
                    <li key={verdict.url} className="truncate text-save-700" title={verdict.url}>
                      ✓ {pathOf(verdict.url)}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            {inline.hasResults ? (
              <details className="pt-0.5">
                <summary className="cursor-pointer font-semibold text-brand-600 underline">View Details</summary>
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
