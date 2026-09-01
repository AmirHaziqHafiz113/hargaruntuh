"use client";

import Link from "next/link";
import { useActionState } from "react";

import { discoverSiteAction } from "@/lib/admin/retailers/discovery-actions";
import { IDLE_DISCOVER_SITE_STATE } from "@/lib/admin/retailers/discovery-types";

interface DiscoverSiteButtonProps {
  sourceId: string;
  sourceName: string;
}

/**
 * Manually triggers src/operations/retailers/discovery-runner.ts for one
 * `web-crawl` source and renders its safe, count-only summary inline —
 * same shape as RunSourceButton.tsx (confirm, disable while pending,
 * render the action's own typed result). Never shows a raw error list,
 * only the counts discoverSiteAction returns.
 */
export function DiscoverSiteButton({ sourceId, sourceName }: DiscoverSiteButtonProps) {
  const boundAction = discoverSiteAction.bind(null, sourceId);
  const [state, formAction, isPending] = useActionState(boundAction, IDLE_DISCOVER_SITE_STATE);

  return (
    <div>
      <form
        action={formAction}
        onSubmit={(event) => {
          if (!window.confirm(`Discover deal-worthy pages for "${sourceName}"? This fetches robots.txt, sitemaps, and a few pages from the live site, prioritizing sale/clearance/promo sections.`)) {
            event.preventDefault();
          }
        }}
      >
        <button
          type="submit"
          disabled={isPending}
          className="inline-flex h-8 items-center justify-center rounded-lg border border-brand-300 px-3 text-xs font-semibold whitespace-nowrap text-brand-700 hover:bg-brand-50 disabled:opacity-50"
        >
          {isPending ? "Discovering..." : "Discover Deals"}
        </button>
      </form>

      {state.status === "error" ? <p className="mt-1 max-w-48 text-[11px] text-danger-600">{state.message}</p> : null}

      {state.status === "ok" ? (
        <div className="mt-1 max-w-48 space-y-0.5 text-[11px] text-ink-500">
          <p className="font-semibold text-save-700">{state.summary.pagesFound} pages found</p>
          <p>
            {state.summary.productCandidates} product · {state.summary.categoryCandidates} category ·{" "}
            {state.summary.saleCandidates} sale
          </p>
          <p>
            {state.summary.blocked} blocked · {state.summary.errorCount} errors
          </p>
          <Link href={`/admin/sources/${sourceId}/discovery`} className="block font-semibold text-brand-600 underline">
            View discovered pages →
          </Link>
        </div>
      ) : null}
    </div>
  );
}
