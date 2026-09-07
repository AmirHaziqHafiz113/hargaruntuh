"use client";

/**
 * Active Shopee deal revalidation — admin-tab side (task Part B).
 *
 * Every actual recheck request runs as a Server Action inside THIS already-
 * authenticated admin tab — see recheckShopeeDealAction's own doc for why a
 * true tab-independent trigger is out of scope. What this hook adds beyond
 * a plain "Recheck Now" button is listening for the extension's
 * CHEAPSKIT_SHOPEE_RECHECK_ALARM relay (background.js's alarm, forwarded
 * only when this exact tab is open — see background.js's own doc) and
 * running the same small due-batch the alarm intends, capped at
 * MAX_RECHECKS_PER_ALARM, reusing recheckShopeeDealAction one deal at a
 * time — no second recheck implementation for the alarm path vs. the
 * manual path.
 */

import { useCallback, useEffect, useRef, useState } from "react";

import {
  loadShopeeDealFreshnessAction,
  recheckShopeeDealAction,
  recheckShopeeDealWithCapturedFactsAction,
} from "@/lib/admin/shopee/recheck-actions";
import type { ShopeeDealFreshnessRow, ShopeeDealFreshnessSummary } from "@/shopee/recheck";

import { useShopeeCapture } from "./useShopeeCapture";

const RECHECK_ALARM_MESSAGE_SOURCE = "cheapskit-extension";
const MAX_AUTO_RECHECKS_PER_TRIGGER = 5;

export interface RecheckActivity {
  dealId: string;
  status: "running" | "done" | "error";
  outcomeLabel?: string;
}

export interface UseShopeeFreshnessResult {
  summary: ShopeeDealFreshnessSummary;
  refreshing: boolean;
  activity: Record<string, RecheckActivity>;
  refresh: () => Promise<void>;
  recheckOne: (deal: Pick<ShopeeDealFreshnessRow, "dealId" | "currentPrice" | "affiliateUrl">) => Promise<void>;
  recheckDueNow: () => Promise<void>;
}

/** Pure — the human-readable summary of a single recheck outcome, shared by manual and alarm-triggered rechecks. */
export function describeRecheckOutcome(outcome: Awaited<ReturnType<typeof recheckShopeeDealAction>>): string {
  if (outcome.status !== "result") {
    return outcome.status === "error" ? outcome.message : "No result yet.";
  }

  if (outcome.outcome.outcome === "UNCHANGED") {
    return "No change — freshness updated.";
  }

  if (outcome.outcome.outcome === "UNRESOLVED") {
    return "Could not verify automatically — needs browser capture or manual attention.";
  }

  const result = outcome.outcome.result;

  if (result.status === "STRONG_DEAL" || result.status === "ALREADY_EXISTS") {
    return "Still a strong deal — remains active.";
  }

  return "No longer qualifies — deal expired.";
}

export function useShopeeFreshness(initialSummary: ShopeeDealFreshnessSummary): UseShopeeFreshnessResult {
  const [summary, setSummary] = useState(initialSummary);
  const [refreshing, setRefreshing] = useState(false);
  const [activity, setActivity] = useState<Record<string, RecheckActivity>>({});
  const runningDueBatchRef = useRef(false);
  const capture = useShopeeCapture();

  const refresh = useCallback(async () => {
    setRefreshing(true);

    try {
      const result = await loadShopeeDealFreshnessAction();

      if (!("error" in result)) {
        setSummary(result);
      }
    } finally {
      setRefreshing(false);
    }
  }, []);

  const recheckOne = useCallback(
    async (deal: Pick<ShopeeDealFreshnessRow, "dealId" | "currentPrice" | "affiliateUrl">) => {
      setActivity((current) => ({ ...current, [deal.dealId]: { dealId: deal.dealId, status: "running" } }));

      let outcome = await recheckShopeeDealAction({
        dealId: deal.dealId,
        currentPrice: deal.currentPrice,
        affiliateUrl: deal.affiliateUrl,
      });

      // Server-side extraction alone was insufficient — fall back to the
      // SAME browser-capture bridge the bulk queue and single-link form
      // already use (task Part B: "background inactive tab -> existing
      // Shopee capture"), never a second capture mechanism.
      if (outcome.status === "result" && outcome.outcome.outcome === "UNRESOLVED") {
        const resolved = outcome.outcome.resolved;

        if (resolved.status === "NEEDS_PRODUCT_DATA" || resolved.status === "BROWSER_RESOLUTION_REQUIRED") {
          const shopId = "shopId" in resolved ? (resolved.shopId ?? null) : null;
          const itemId = "itemId" in resolved ? (resolved.itemId ?? null) : null;
          const captured = await runCapture(capture, deal.affiliateUrl, shopId, itemId);

          if (captured) {
            outcome = await recheckShopeeDealWithCapturedFactsAction(deal.affiliateUrl, captured);
          }
        }
      }

      setActivity((current) => ({
        ...current,
        [deal.dealId]: { dealId: deal.dealId, status: outcome.status === "error" ? "error" : "done", outcomeLabel: describeRecheckOutcome(outcome) },
      }));

      await refresh();
    },
    [capture, refresh]
  );

  const recheckDueNow = useCallback(async () => {
    if (runningDueBatchRef.current) {
      return;
    }

    runningDueBatchRef.current = true;

    try {
      const latest = await loadShopeeDealFreshnessAction();

      if ("error" in latest) {
        return;
      }

      const due = latest.deals.filter((deal) => deal.freshness !== "FRESH").slice(0, MAX_AUTO_RECHECKS_PER_TRIGGER);

      // Sequential, one at a time — same posture as the bulk intake queue
      // (task section 4/T): never runs several rechecks concurrently.
      for (const deal of due) {
        await recheckOne(deal);
      }
    } finally {
      runningDueBatchRef.current = false;
    }
  }, [recheckOne]);

  useEffect(() => {
    function handleMessage(event: MessageEvent) {
      if (event.source !== window || event.origin !== window.location.origin) {
        return;
      }

      const data = event.data as { source?: unknown; type?: unknown } | null;

      if (!data || data.source !== RECHECK_ALARM_MESSAGE_SOURCE || data.type !== "CHEAPSKIT_SHOPEE_RECHECK_ALARM") {
        return;
      }

      void recheckDueNow();
    }

    window.addEventListener("message", handleMessage);

    return () => window.removeEventListener("message", handleMessage);
  }, [recheckDueNow]);

  return { summary, refreshing, activity, refresh, recheckOne, recheckDueNow };
}

async function runCapture(
  capture: ReturnType<typeof useShopeeCapture>,
  affiliateUrl: string,
  shopId: string | null,
  itemId: string | null
): Promise<Parameters<typeof recheckShopeeDealWithCapturedFactsAction>[1] | null> {
  capture.startCapture(affiliateUrl, shopId, itemId);

  return new Promise((resolve) => {
    const check = () => {
      if (capture.state.phase === "captured") {
        resolve(capture.state.facts);

        return;
      }

      if (capture.state.phase === "failed") {
        resolve(null);

        return;
      }

      setTimeout(check, 200);
    };

    check();
  });
}
