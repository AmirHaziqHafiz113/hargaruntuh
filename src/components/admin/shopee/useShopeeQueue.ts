"use client";

/**
 * Sequential bulk Shopee affiliate-link queue (task Part A).
 *
 * V1 storage note (task section 10): queue state lives ONLY in this hook's
 * React state — there is no queue table (no existing schema fits a per-link
 * queue; see the feature's own final report) and no migration is added for
 * one. This means: navigating away from /admin/sources/shopee or reloading
 * mid-batch loses queue progress — already-published/expired deals are
 * unaffected (they're already durably persisted by the reused pipeline),
 * only the in-memory queue UI state is lost. A paused/interrupted batch
 * must be re-pasted to resume; re-processing an already-published item is
 * safe and cheap (the existing ALREADY_EXISTS short-circuit in
 * src/shopee/analyze.ts handles it without a duplicate write or a second AI
 * call).
 *
 * Every pure decision this hook makes (parsing, retry policy, duplicate
 * detection, next-item selection, result classification) is factored out
 * into plain, exported functions below — this project's test suite is
 * deliberately Node-only with no React rendering (see vitest.config.mts and
 * DealImage.tsx's own precedent), so the hook itself stays a thin,
 * untested-by-design wrapper around these.
 */

import { useCallback, useEffect, useRef, useState } from "react";

import {
  analyzeCapturedShopeeLinkAction,
  analyzeShopeeLinkForQueueAction,
} from "@/lib/admin/shopee/actions";
import type { ShopeeIntakeActionState } from "@/lib/admin/shopee/types";
import type { AnalyzeShopeeLinkResult } from "@/shopee/types";

import { extractCapturedResult } from "./select-display-result";
import { useShopeeCapture, type CapturedShopeeFacts, type ShopeeCaptureFailureReason } from "./useShopeeCapture";

export const MAX_QUEUE_ITEMS = 50;
export const MAX_ITEM_RETRIES = 2;

export type ShopeeQueueItemStatus =
  | "PENDING"
  | "RESOLVING"
  | "CAPTURING"
  | "ANALYZING"
  | "PUBLISHED"
  | "REJECTED"
  | "FAILED"
  | "LOGIN_REQUIRED"
  | "DUPLICATE";

export interface ShopeeQueueItem {
  id: string;
  affiliateUrl: string;
  status: ShopeeQueueItemStatus;
  title?: string;
  currentPrice?: number;
  verdict?: string;
  score?: number;
  error?: string;
  retryCount: number;
  shopId?: string;
  itemId?: string;
  /** Set only when status === "DUPLICATE" — the earlier item in this same batch whose outcome stands instead. */
  duplicateOfId?: string;
}

// -----------------------------------------------------------------------------
// Pure logic — tested directly, no rendering required.
// -----------------------------------------------------------------------------

export interface ParsedQueueInput {
  urls: string[];
  blankLinesIgnored: number;
  duplicatesRemoved: number;
  /** True when more than MAX_QUEUE_ITEMS distinct, non-blank URLs were pasted — only the first MAX_QUEUE_ITEMS are kept. */
  truncated: boolean;
}

/**
 * A: N pasted lines -> N queue entries. B: blank lines ignored. C: exact
 * duplicate lines deduped. D: bounded at MAX_QUEUE_ITEMS. M: every URL is
 * only ever whitespace-trimmed at the LINE level — never parsed, rewritten,
 * or stripped of query/tracking parameters, so the exact affiliate URL
 * reaches listings.affiliate_url unchanged.
 */
export function parseQueueInput(rawText: string): ParsedQueueInput {
  const lines = rawText.split(/\r?\n/).map((line) => line.trim());
  const nonBlank = lines.filter((line) => line.length > 0);
  const blankLinesIgnored = lines.length - nonBlank.length;

  const seen = new Set<string>();
  const deduped: string[] = [];

  for (const line of nonBlank) {
    if (!seen.has(line)) {
      seen.add(line);
      deduped.push(line);
    }
  }

  const duplicatesRemoved = nonBlank.length - deduped.length;
  const truncated = deduped.length > MAX_QUEUE_ITEMS;
  const urls = truncated ? deduped.slice(0, MAX_QUEUE_ITEMS) : deduped;

  return { urls, blankLinesIgnored, duplicatesRemoved, truncated };
}

export function buildQueueItems(urls: string[], makeId: (url: string, index: number) => string = defaultQueueItemId): ShopeeQueueItem[] {
  return urls.map((affiliateUrl, index) => ({
    id: makeId(affiliateUrl, index),
    affiliateUrl,
    status: "PENDING",
    retryCount: 0,
  }));
}

function defaultQueueItemId(_url: string, index: number): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `queue-item-${index}-${Date.now()}`;
}

/** E/K/L: at most one PENDING item is ever selected, and never while paused — this is the entire "concurrency never exceeds 1" / pause guarantee, enforced by construction rather than a lock. */
export function selectNextQueueItem(items: ShopeeQueueItem[], paused: boolean): ShopeeQueueItem | null {
  if (paused) {
    return null;
  }

  return items.find((item) => item.status === "PENDING") ?? null;
}

/** J: only a genuinely transient failure is retried, and only up to MAX_ITEM_RETRIES times. */
export function shouldRetryTransientFailure(retryCount: number): boolean {
  return retryCount < MAX_ITEM_RETRIES;
}

/**
 * N: once an item's shopId/itemId is known, find an EARLIER item in the
 * same batch with the same identity (never a later, not-yet-processed one —
 * duplicate detection only ever looks backward at already-resolved items).
 * Never matches an item that is itself already marked DUPLICATE — a
 * duplicate always points at the original, never chains.
 */
export function findEarlierDuplicate(items: ShopeeQueueItem[], shopId: string, itemId: string, currentItemId: string): ShopeeQueueItem | null {
  return (
    items.find(
      (item) => item.id !== currentItemId && item.status !== "DUPLICATE" && item.shopId === shopId && item.itemId === itemId
    ) ?? null
  );
}

interface ResultClassification {
  status: Exclude<ShopeeQueueItemStatus, "PENDING" | "RESOLVING" | "CAPTURING" | "ANALYZING" | "DUPLICATE"> | "TRANSIENT";
  verdict?: string;
  score?: number;
  error?: string;
}

/**
 * O/P: STRONG_DEAL/ALREADY_EXISTS reuse the existing publication pipeline
 * verbatim (nothing here decides publication — it already happened, or
 * didn't, inside analyzeShopeeAffiliateLink/runShopeeDealPipeline by the
 * time this function ever sees a result). This only maps that ALREADY-
 * DECIDED outcome onto a queue-display status.
 */
export function classifyAnalysisResult(result: AnalyzeShopeeLinkResult): ResultClassification {
  if (result.status === "STRONG_DEAL" || result.status === "ALREADY_EXISTS") {
    return { status: "PUBLISHED", verdict: result.status, score: "score" in result ? result.score : undefined };
  }

  if (
    result.status === "NOT_A_DEAL" ||
    result.status === "MARKET_BENCHMARK_UNAVAILABLE" ||
    result.status === "WATCH" ||
    result.status === "IGNORE"
  ) {
    return { status: "REJECTED", verdict: result.status, score: "score" in result ? result.score : undefined };
  }

  if (result.status === "RESOLUTION_FAILED") {
    return { status: "TRANSIENT", error: result.reason };
  }

  // INVALID_URL, NOT_SHOPEE, AI_UNAVAILABLE, CAPTURE_IDENTITY_MISMATCH — a
  // genuine, non-transient problem with THIS link; retrying it verbatim
  // would not help. NEEDS_PRODUCT_DATA/BROWSER_RESOLUTION_REQUIRED are
  // handled by the caller via browser capture BEFORE reaching this
  // function in the normal flow; if one still arrives here (capture
  // unavailable/also insufficient), it's likewise a final FAILED, not a
  // silent retry loop.
  return { status: "FAILED", error: "reason" in result ? result.reason : "This link could not be analysed." };
}

/**
 * Browser-capture failures mapped onto the same queue vocabulary.
 *
 * Production bug fix (task Part 6): CAPTURE_INCOMPLETE used to be mapped
 * straight to LOGIN_REQUIRED, on the theory that it was the closest
 * available "something blocked reading" signal. That was too aggressive —
 * the extension's own capture-session.js now already retries an
 * ambiguous/not-yet-ready read for the FULL capture deadline
 * (CAPTURE_OPERATION_TIMEOUT_MS) before ever reporting CAPTURE_INCOMPLETE
 * at all, so by the time it reaches here it genuinely means "ran out of
 * time still ambiguous" — the same class of outcome as CAPTURE_TIMEOUT,
 * not evidence of a login wall. It is now TRANSIENT (retryable), exactly
 * like CAPTURE_TIMEOUT.
 *
 * LOGIN_REQUIRED is reported ONLY for CAPTURE_LOGIN_REQUIRED — real,
 * deterministic evidence of a Shopee login/verification wall
 * (isShopeeLoginPage, capture-session.js), never inferred from a merely
 * incomplete extraction (task: "do not infer login requirement from
 * generic incomplete extraction").
 *
 * CAPTURE_EXTENSION_NOT_FOUND is a separate, unambiguous problem (the
 * extension itself isn't installed/enabled) and is reported as FAILED with
 * its own clear message instead.
 */
export function classifyCaptureFailure(reason: ShopeeCaptureFailureReason): ResultClassification {
  if (reason === "CAPTURE_TIMEOUT" || reason === "CAPTURE_INCOMPLETE") {
    return {
      status: "TRANSIENT",
      error:
        reason === "CAPTURE_TIMEOUT"
          ? "Capture timed out waiting for the Shopee page to load."
          : "Could not confidently read this product's price within the capture deadline.",
    };
  }

  if (reason === "CAPTURE_LOGIN_REQUIRED") {
    return { status: "LOGIN_REQUIRED", error: "Shopee showed a login/verification page — sign in manually, then retry this item." };
  }

  if (reason === "CAPTURE_EXTENSION_NOT_FOUND") {
    return { status: "FAILED", error: "Cheapskit Shopee Capture extension is not installed or enabled." };
  }

  return { status: "FAILED", error: reason === "CAPTURE_IDENTITY_MISMATCH" ? "The captured page did not match this product." : "That doesn't look like a Shopee product page." };
}

export function needsBrowserCapture(result: AnalyzeShopeeLinkResult): result is Extract<AnalyzeShopeeLinkResult, { status: "NEEDS_PRODUCT_DATA" | "BROWSER_RESOLUTION_REQUIRED" }> {
  return result.status === "NEEDS_PRODUCT_DATA" || result.status === "BROWSER_RESOLUTION_REQUIRED";
}

function extractIdentity(result: AnalyzeShopeeLinkResult): { shopId?: string; itemId?: string; title?: string; currentPrice?: number } {
  if ("facts" in result) {
    return { shopId: result.facts.shopId, itemId: result.facts.itemId, title: result.facts.title, currentPrice: result.facts.currentPrice ?? undefined };
  }

  if (result.status === "NEEDS_PRODUCT_DATA") {
    return { shopId: result.shopId ?? undefined, itemId: result.itemId ?? undefined };
  }

  return {};
}

// -----------------------------------------------------------------------------
// The hook itself — thin orchestration, intentionally not unit-tested here.
// -----------------------------------------------------------------------------

export interface UseShopeeQueueResult {
  items: ShopeeQueueItem[];
  paused: boolean;
  processing: boolean;
  currentItemId: string | null;
  enqueue: (rawText: string) => ParsedQueueInput;
  start: () => void;
  pause: () => void;
  resume: () => void;
  reset: () => void;
}

export function useShopeeQueue(): UseShopeeQueueResult {
  const [items, setItems] = useState<ShopeeQueueItem[]>([]);
  const [paused, setPaused] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [currentItemId, setCurrentItemId] = useState<string | null>(null);
  const itemsRef = useRef<ShopeeQueueItem[]>([]);
  const pausedRef = useRef(false);
  const runningRef = useRef(false);
  const capture = useShopeeCapture();

  // Kept in refs (not just state) so runLoop's while-loop always reads the
  // LATEST items/paused value without needing to be re-created every
  // render — refs are synced from state in an effect, never mutated during
  // render itself.
  useEffect(() => {
    itemsRef.current = items;
  }, [items]);

  useEffect(() => {
    pausedRef.current = paused;
  }, [paused]);

  const updateItem = useCallback((id: string, patch: Partial<ShopeeQueueItem>) => {
    setItems((current) => current.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  }, []);

  const finishItem = useCallback(
    async (item: ShopeeQueueItem, classification: ResultClassification) => {
      if (classification.status === "TRANSIENT") {
        const retryCount = item.retryCount + 1;

        if (shouldRetryTransientFailure(item.retryCount)) {
          updateItem(item.id, { status: "PENDING", retryCount, error: classification.error });

          return;
        }

        updateItem(item.id, { status: "FAILED", retryCount, error: classification.error });

        return;
      }

      updateItem(item.id, {
        status: classification.status,
        verdict: classification.verdict,
        score: classification.score,
        error: classification.error,
      });
    },
    [updateItem]
  );

  const processOneItem = useCallback(
    async (item: ShopeeQueueItem) => {
      updateItem(item.id, { status: "RESOLVING" });

      const actionState = await analyzeShopeeLinkForQueueAction(item.affiliateUrl);
      let finalState: ShopeeIntakeActionState = actionState;

      if (actionState.status === "result" && needsBrowserCapture(actionState.result)) {
        const identity = extractIdentity(actionState.result);

        updateItem(item.id, { status: "CAPTURING", shopId: identity.shopId, itemId: identity.itemId });

        const captured = await runBrowserCapture(capture, item.affiliateUrl, identity.shopId ?? null, identity.itemId ?? null);

        if (captured.status === "captured") {
          updateItem(item.id, { status: "ANALYZING" });
          finalState = await analyzeCapturedShopeeLinkAction(item.affiliateUrl, captured.facts);
        } else {
          const classification = classifyCaptureFailure(captured.reason);

          await finishItem(item, classification);

          return;
        }
      } else {
        updateItem(item.id, { status: "ANALYZING" });
      }

      if (finalState.status === "error") {
        await finishItem(item, { status: "TRANSIENT", error: finalState.message });

        return;
      }

      const result = extractCapturedResult(finalState);

      if (!result) {
        await finishItem(item, { status: "FAILED", error: "No result returned." });

        return;
      }

      const identity = extractIdentity(result);
      const duplicate = identity.shopId && identity.itemId ? findEarlierDuplicate(itemsRef.current, identity.shopId, identity.itemId, item.id) : null;

      if (duplicate) {
        updateItem(item.id, {
          status: "DUPLICATE",
          duplicateOfId: duplicate.id,
          shopId: identity.shopId,
          itemId: identity.itemId,
          title: identity.title,
        });

        return;
      }

      const classification = classifyAnalysisResult(result);

      updateItem(item.id, { title: identity.title, currentPrice: identity.currentPrice, shopId: identity.shopId, itemId: identity.itemId });
      await finishItem(item, classification);
    },
    [capture, finishItem, updateItem]
  );

  const runLoop = useCallback(async () => {
    if (runningRef.current) {
      return;
    }

    runningRef.current = true;
    setProcessing(true);

    try {
      // Concurrency = 1 by construction: this loop only ever awaits ONE
      // item's full completion (including any browser capture) before
      // asking selectNextQueueItem for the next one.
      while (true) {
        const next = selectNextQueueItem(itemsRef.current, pausedRef.current);

        if (!next) {
          break;
        }

        setCurrentItemId(next.id);
        await processOneItem(next);
        setCurrentItemId(null);
      }
    } finally {
      runningRef.current = false;
      setProcessing(false);
    }
  }, [processOneItem]);

  const enqueue = useCallback((rawText: string): ParsedQueueInput => {
    const parsed = parseQueueInput(rawText);

    setItems((current) => [...current, ...buildQueueItems(parsed.urls)]);

    return parsed;
  }, []);

  const start = useCallback(() => {
    setPaused(false);
    void runLoop();
  }, [runLoop]);

  const pause = useCallback(() => {
    // Never mid-item: the running item's own await already in flight simply
    // finishes; selectNextQueueItem just won't be handed another one.
    setPaused(true);
  }, []);

  const resume = useCallback(() => {
    setPaused(false);
    void runLoop();
  }, [runLoop]);

  const reset = useCallback(() => {
    setItems([]);
    setPaused(false);
    setCurrentItemId(null);
  }, []);

  return { items, paused, processing, currentItemId, enqueue, start, pause, resume, reset };
}

type BrowserCaptureOutcome = { status: "captured"; facts: CapturedShopeeFacts } | { status: "failed"; reason: ShopeeCaptureFailureReason };

/** Drives useShopeeCapture's async phases to a terminal outcome for one queue item — the hook's own state (`state.phase`) can't be `await`ed directly, so this polls it via a microtask loop bounded by the hook's own internal timeouts (it always resolves — CAPTURE_TIMEOUT/CAPTURE_EXTENSION_NOT_FOUND are themselves terminal "failed" phases). */
async function runBrowserCapture(
  capture: ReturnType<typeof useShopeeCapture>,
  affiliateUrl: string,
  shopId: string | null,
  itemId: string | null
): Promise<BrowserCaptureOutcome> {
  capture.startCapture(affiliateUrl, shopId, itemId);

  return new Promise((resolve) => {
    const check = () => {
      if (capture.state.phase === "captured") {
        resolve({ status: "captured", facts: capture.state.facts });

        return;
      }

      if (capture.state.phase === "failed") {
        resolve({ status: "failed", reason: capture.state.reason });

        return;
      }

      setTimeout(check, 200);
    };

    check();
  });
}
