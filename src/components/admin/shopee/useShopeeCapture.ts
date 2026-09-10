"use client";

/**
 * Browser side of the Shopee capture bridge (task section 10):
 *
 *   ShopeeIntakeForm --window.postMessage--> content/admin-bridge.js
 *     --chrome.runtime--> background.js --chrome.tabs.create-->
 *     content/shopee-capture.js (on the opened Shopee tab)
 *     --chrome.runtime--> background.js --chrome.tabs.sendMessage-->
 *     content/admin-bridge.js --window.postMessage--> (back here)
 *
 * See tools/shopee-capture-extension/README.md for the full diagram. This
 * hook only ever talks to `window` (postMessage) — it has no chrome.*
 * extension API access itself (it runs as ordinary page JS), and it never
 * creates a public API endpoint: everything stays inside this one
 * already-authenticated browser tab until the admin explicitly submits the
 * reviewed facts via analyzeCapturedShopeeLinkAction.
 *
 * Every message is checked for `event.source === window` and
 * `event.origin === window.location.origin` before being read — the same
 * defense-in-depth admin-bridge.js applies on its side.
 */

import { useCallback, useEffect, useRef, useState } from "react";

const PAGE_MESSAGE_SOURCE = "cheapskit-admin";
const EXTENSION_MESSAGE_SOURCE = "cheapskit-extension";

/** How long to wait for content/admin-bridge.js to ack — proves the extension is installed and enabled on this page. */
const ACK_TIMEOUT_MS = 1800;
/**
 * Backstop only — never the authoritative deadline. The extension's OWN
 * poll budget, `CAPTURE_OPERATION_TIMEOUT_MS` in
 * tools/shopee-capture-extension/src/capture-session.js, is 45_000ms and is
 * what actually decides when a capture gives up; this value is kept
 * deliberately LARGER, with a real margin for message-passing/relay
 * overhead, so this timer never fires — and never sends CAPTURE_ABORT —
 * while the extension is still legitimately working within its own bound
 * (production bug fix, task Part 7: "do not have competing timers"). If
 * that extension-side constant ever changes, update this one to match
 * (keep the margin). Exported so a test can assert the margin actually
 * holds (see useShopeeCapture.test.ts) — the two constants live in
 * genuinely separate projects (extension vs. this Next.js app) with no
 * shared import possible, so keeping them in sync is a convention this
 * test enforces on this side.
 */
export const RESULT_TIMEOUT_MS = 52_000;

/** How long to wait for a PONG before concluding the extension isn't connected — deliberately short; this is a presence check, not a capture. */
const PING_TIMEOUT_MS = 1500;

/**
 * Whether `data` is a valid PONG answering `expectedPingId` — pulled out as
 * a pure predicate (no `window`/event access at all) so this matching
 * logic is directly unit-testable with plain objects. jsdom's `postMessage`
 * does not populate `event.source`/`event.origin` for same-window dispatch
 * (a known jsdom limitation, confirmed against this project's jsdom
 * version — not a gap in the real check below, which real Chrome populates
 * correctly), so the full round-trip is verified manually against a real
 * browser rather than simulated end-to-end in this test suite; this
 * predicate is what a test CAN exercise deterministically.
 */
export function isReadyPongMessage(data: unknown, expectedPingId: string): boolean {
  const message = data as { source?: unknown; type?: unknown; pingId?: unknown } | null;

  return Boolean(
    message && message.source === EXTENSION_MESSAGE_SOURCE && message.type === "CHEAPSKIT_SHOPEE_PONG" && message.pingId === expectedPingId
  );
}

/**
 * Extension readiness handshake (production bug fix, task section 2): a
 * cheap presence check, answerable by content/admin-bridge.js the instant
 * it's injected — it never touches background.js or opens any tab. Used
 * BEFORE the queue creates any items, so 50 links are never queued only to
 * silently sit there if the extension isn't actually connected.
 *
 * A plain, framework-free async function (not a hook) — deliberately
 * callable from shopee-queue-controller.ts, which has zero React
 * dependency itself, exactly like startCapture's own message-passing
 * pattern but without needing component state.
 */
export function checkShopeeExtensionReady(): Promise<boolean> {
  return new Promise((resolve) => {
    const pingId = crypto.randomUUID();
    let settled = false;

    function finish(ready: boolean) {
      if (settled) {
        return;
      }

      settled = true;
      window.removeEventListener("message", handleMessage);
      resolve(ready);
    }

    function handleMessage(event: MessageEvent) {
      if (event.source !== window || event.origin !== window.location.origin) {
        return;
      }

      if (isReadyPongMessage(event.data, pingId)) {
        finish(true);
      }
    }

    window.addEventListener("message", handleMessage);
    window.postMessage({ source: PAGE_MESSAGE_SOURCE, type: "CHEAPSKIT_SHOPEE_PING", pingId }, window.location.origin);

    setTimeout(() => finish(false), PING_TIMEOUT_MS);
  });
}

/**
 * Tells the extension's dedicated capture worker window (background.js) to
 * close — sent once per batch, when the queue controller determines the
 * whole run has genuinely finished, was cancelled, or reset (never
 * per-item; see shopee-queue-controller.ts's runLoop/reset). A plain,
 * framework-free function for the same reason checkShopeeExtensionReady is
 * — callable directly from the controller, no React dependency.
 */
export function notifyShopeeQueueComplete(): void {
  window.postMessage({ source: PAGE_MESSAGE_SOURCE, type: "CHEAPSKIT_SHOPEE_QUEUE_COMPLETE" }, window.location.origin);
}

export interface CapturedShopeePriceBreakdown {
  originalPrice?: unknown;
  productDiscount?: unknown;
  shopVoucherDiscount?: unknown;
  voucherDiscount?: unknown;
  estimatedPrice?: unknown;
}

export interface CapturedShopeeFacts {
  shopId: string;
  itemId: string;
  title: string;
  currentPrice: number;
  /** "After Voucher" price safety (task: AFTER-VOUCHER SAFETY) — the extension's own DOM-scan qualifier for `currentPrice`, re-validated server-side (validate-captured-facts.ts) before trusting it. */
  priceQualifier: "NORMAL" | "AFTER_VOUCHER" | "UNKNOWN";
  referencePrice: number | null;
  currency: string;
  availability: "in_stock" | "out_of_stock" | "unknown";
  imageUrl: string | null;
  canonicalUrl: string;
  /** Present only when the product page's Price Breakdown popup was readable (task Part A) — passed through untouched to analyzeCapturedShopeeLinkAction, which re-validates every field server-side (validate-price-breakdown.ts) before trusting any of it. */
  priceBreakdown?: CapturedShopeePriceBreakdown;
}

export const CAPTURE_FAILURE_REASONS = [
  "CAPTURE_EXTENSION_NOT_FOUND",
  "CAPTURE_TIMEOUT",
  "CAPTURE_INCOMPLETE",
  "CAPTURE_IDENTITY_MISMATCH",
  "CAPTURE_UNSUPPORTED_PAGE",
  /**
   * Deterministic evidence of a Shopee login/verification wall
   * (isShopeeLoginPage, capture-session.js) — never inferred from a
   * generic incomplete/ambiguous extraction. See useShopeeQueue.ts's
   * classifyCaptureFailure for why this is the ONLY capture failure reason
   * that maps to the queue's actionable LOGIN_REQUIRED status.
   */
  "CAPTURE_LOGIN_REQUIRED",
] as const;
export type ShopeeCaptureFailureReason = (typeof CAPTURE_FAILURE_REASONS)[number];

function isCaptureFailureReason(value: unknown): value is ShopeeCaptureFailureReason {
  return typeof value === "string" && (CAPTURE_FAILURE_REASONS as readonly string[]).includes(value);
}

/**
 * `captureId` is present on every non-idle phase (production bug fix,
 * cleanup task section 7 — the odd/even CAPTURE_IDENTITY_MISMATCH pattern
 * in bulk file-import queues). See shopee-queue-controller.ts's
 * `runBrowserCapture` for why this exists: it is the ONLY reliable way a
 * caller polling `state` from OUTSIDE this hook (across a React commit +
 * effect propagation gap — see setCaptureBridge's own doc) can tell "this
 * captured/failed state belongs to the capture I JUST started" apart from
 * "this is stale leftover state from the PREVIOUS item's own capture,
 * which this hook has not yet had a chance to reset to 'waiting' for the
 * new one." Without it, a caller reading `state` immediately after calling
 * `startCapture()` — before any render has flushed — could misread a
 * previous item's terminal outcome as the new item's own result.
 */
export type ShopeeCaptureState =
  | { phase: "idle" }
  | { phase: "waiting"; captureId: string }
  | { phase: "captured"; captureId: string; facts: CapturedShopeeFacts }
  /**
   * `actualShopId`/`actualItemId` are diagnostics only, populated ONLY for a
   * CAPTURE_IDENTITY_MISMATCH failure (see the extension's capture-session.js
   * — this is the identity the captured page actually resolved to, threaded
   * through unchanged). Used by shopee-queue-controller.ts's
   * [shopee-file-item] logging (file-import identity hardening) to record
   * expected-vs-actual; never consulted by any capture decision.
   */
  | { phase: "failed"; captureId: string; reason: ShopeeCaptureFailureReason; actualShopId?: string; actualItemId?: string };

interface IncomingCaptureMessage {
  source?: unknown;
  type?: unknown;
  captureId?: unknown;
  status?: unknown;
  facts?: unknown;
  actualShopId?: unknown;
  actualItemId?: unknown;
}

export function useShopeeCapture() {
  const [state, setState] = useState<ShopeeCaptureState>({ phase: "idle" });
  const captureIdRef = useRef<string | null>(null);
  const ackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const resultTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearTimers = useCallback(() => {
    if (ackTimerRef.current) {
      clearTimeout(ackTimerRef.current);
    }

    if (resultTimerRef.current) {
      clearTimeout(resultTimerRef.current);
    }

    ackTimerRef.current = null;
    resultTimerRef.current = null;
  }, []);

  useEffect(() => {
    function handleMessage(event: MessageEvent) {
      if (event.source !== window || event.origin !== window.location.origin) {
        return;
      }

      const data = event.data as IncomingCaptureMessage | null;

      if (!data || data.source !== EXTENSION_MESSAGE_SOURCE || typeof data.captureId !== "string") {
        return;
      }

      if (!captureIdRef.current || data.captureId !== captureIdRef.current) {
        return;
      }

      if (data.type === "CHEAPSKIT_SHOPEE_CAPTURE_ACK") {
        if (ackTimerRef.current) {
          clearTimeout(ackTimerRef.current);
          ackTimerRef.current = null;
        }

        resultTimerRef.current = setTimeout(() => {
          const timedOutCaptureId = captureIdRef.current;

          captureIdRef.current = null;

          if (timedOutCaptureId) {
            setState({ phase: "failed", captureId: timedOutCaptureId, reason: "CAPTURE_TIMEOUT" });

            // Tells the extension to close the orphaned Shopee tab it opened
            // for this capture (task Part A section 5/9) — the tab's own
            // content script never reported back in time, so nothing else
            // would ever ask for it to be closed.
            window.postMessage(
              { source: PAGE_MESSAGE_SOURCE, type: "CHEAPSKIT_SHOPEE_CAPTURE_ABORT", captureId: timedOutCaptureId },
              window.location.origin
            );
          }
        }, RESULT_TIMEOUT_MS);

        return;
      }

      if (data.type === "CHEAPSKIT_SHOPEE_CAPTURE_RESULT") {
        // `data.captureId` is already validated as a string equal to
        // captureIdRef.current above — captured into a local const before
        // clearTimers()/nulling captureIdRef.current, so the state this
        // handler produces is unambiguously tagged with the EXACT capture
        // this result belongs to (cleanup task section 7's own fix — see
        // ShopeeCaptureState's own doc for why this tagging is required).
        const resolvedCaptureId = data.captureId;

        clearTimers();
        captureIdRef.current = null;

        if (data.status === "ok") {
          setState({ phase: "captured", captureId: resolvedCaptureId, facts: data.facts as CapturedShopeeFacts });

          return;
        }

        setState({
          phase: "failed",
          captureId: resolvedCaptureId,
          reason: isCaptureFailureReason(data.status) ? data.status : "CAPTURE_TIMEOUT",
          actualShopId: typeof data.actualShopId === "string" ? data.actualShopId : undefined,
          actualItemId: typeof data.actualItemId === "string" ? data.actualItemId : undefined,
        });
      }
    }

    window.addEventListener("message", handleMessage);

    return () => {
      window.removeEventListener("message", handleMessage);
    };
  }, [clearTimers]);

  useEffect(() => clearTimers, [clearTimers]);

  const startCapture = useCallback(
    /**
     * `shopId`/`itemId` are `null` for DISCOVER_IDENTITY_CAPTURE (task:
     * "extend capture to support two modes") — the server could not
     * resolve product identity from its own redirect-following
     * (BROWSER_RESOLUTION_REQUIRED) and the extension instead discovers it
     * from wherever Shopee's own browser/SPA flow settles. Non-null values
     * are the existing VERIFIED_IDENTITY_CAPTURE behaviour, unchanged.
     */
    (affiliateUrl: string, shopId: string | null, itemId: string | null, queueItemId?: string): string => {
      clearTimers();

      const captureId = crypto.randomUUID();

      captureIdRef.current = captureId;
      setState({ phase: "waiting", captureId });

      window.postMessage(
        {
          source: PAGE_MESSAGE_SOURCE,
          type: "CHEAPSKIT_SHOPEE_CAPTURE_START",
          captureId,
          shopId,
          itemId,
          affiliateUrl,
          // Cross-item worker-tab race fix — the QUEUE's own item id (never
          // Shopee's shopId/itemId), threaded through purely for background.js's
          // transition diagnostics (see its own logTransition doc). Undefined
          // for the single-link "Analyse Deal" form, which has no queue item.
          queueItemId,
        },
        window.location.origin
      );

      ackTimerRef.current = setTimeout(() => {
        if (captureIdRef.current === captureId) {
          captureIdRef.current = null;
          setState({ phase: "failed", captureId, reason: "CAPTURE_EXTENSION_NOT_FOUND" });
        }
      }, ACK_TIMEOUT_MS);

      // Returned so a caller polling `state` from OUTSIDE this hook across a
      // React commit/effect propagation gap (shopee-queue-controller.ts's
      // runBrowserCapture) can correlate a later-observed captured/failed
      // state against THIS exact call, never a stale one left over from a
      // previous capture — see ShopeeCaptureState's own doc for the full
      // production-bug-fix rationale (cleanup task section 7).
      return captureId;
    },
    [clearTimers]
  );

  const reset = useCallback(() => {
    clearTimers();
    captureIdRef.current = null;
    setState({ phase: "idle" });
  }, [clearTimers]);

  return { state, startCapture, reset };
}
