"use client";

import { useActionState } from "react";

import { verifyDealAction } from "@/lib/admin/deals/verify-actions";
import { IDLE_VERIFY_DEAL_ACTION_STATE } from "@/lib/admin/deals/types";
import { formatPrice } from "@/lib/format";

interface VerifyDealButtonProps {
  dealId: string;
}

const OUTCOME_LABEL: Record<"activated" | "watch" | "rejected" | "expired" | "failed" | "inconclusive", string> = {
  activated: "Activated",
  watch: "Watching",
  rejected: "Rejected",
  expired: "Expired",
  failed: "Failed",
  inconclusive: "Inconclusive",
};

/**
 * Only ever rendered for a candidate, web-crawl-sourced deal row (see
 * AdminDealsTable.tsx) — the action itself re-checks every eligibility rule
 * regardless (src/deals/verify-website-candidate.ts), this is just the
 * visibility gate so the button never appears where it could never apply.
 *
 * Re-fetches the retailer's page, re-checks the discount against
 * Cheapskit's own observed price history (never the retailer's
 * crossed-out/RRP price), then asks the AI Deal Judge whether it's worth
 * publishing. "Activated" means it just went live and the existing
 * automatic social pipeline may pick it up; "Watching"/"Rejected"/"Failed"/
 * "Inconclusive" all mean nothing new was published.
 */
export function VerifyDealButton({ dealId }: VerifyDealButtonProps) {
  const boundAction = verifyDealAction.bind(null, dealId);
  const [state, formAction, isPending] = useActionState(boundAction, IDLE_VERIFY_DEAL_ACTION_STATE);

  return (
    <div>
      <form
        action={formAction}
        onSubmit={(event) => {
          if (!window.confirm("Re-fetch this retailer's page and verify this candidate deal?")) {
            event.preventDefault();
          }
        }}
      >
        <button
          type="submit"
          disabled={isPending}
          className="inline-flex h-8 w-full items-center justify-center rounded-lg border border-line px-2.5 text-xs font-semibold whitespace-nowrap text-ink-700 hover:border-brand-300 hover:text-brand-600 disabled:opacity-50"
        >
          {isPending ? "Verifying..." : "Verify Deal"}
        </button>
      </form>

      {state.status === "error" || state.status === "not_eligible" ? (
        <p className="mt-1 max-w-44 text-[11px] text-red-600">{state.message}</p>
      ) : null}

      {state.status === "result" ? (
        <div className="mt-1 max-w-44 space-y-0.5 text-[11px] text-ink-500">
          <p
            className={
              state.outcome === "activated"
                ? "font-semibold text-save-700"
                : state.outcome === "failed" || state.outcome === "rejected" || state.outcome === "expired"
                  ? "font-semibold text-red-600"
                  : "font-semibold text-ink-500"
            }
          >
            {OUTCOME_LABEL[state.outcome]}
          </p>
          <p>{state.reason}</p>
          <p>
            Previous: {state.previousObservedPrice !== null ? formatPrice(state.previousObservedPrice) : "—"} · Candidate:{" "}
            {formatPrice(state.candidatePrice)}
          </p>
          <p>Re-fetched: {state.refetchedPrice !== null ? formatPrice(state.refetchedPrice) : "—"}</p>
          <p>
            Confirmed: {state.productConfirmed === null ? "—" : state.productConfirmed ? "Yes" : "No"} · Identity:{" "}
            {state.identityMatched === null ? "—" : state.identityMatched ? "Match" : "Mismatch"}
          </p>
          {state.judgeVerdict !== null ? (
            <p>
              AI Judge: {state.judgeVerdict} ({state.judgeScore})
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
