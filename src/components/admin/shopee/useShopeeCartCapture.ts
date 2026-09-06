"use client";

/**
 * Browser side of the CART-DISCOUNT capture bridge — the second,
 * user-initiated Shopee evidence source (task: "we discovered an
 * IMPORTANT real Shopee pricing case"). Mirrors useShopeeCapture.ts's own
 * bridge exactly, with two differences:
 *
 *   - `startCartCapture` does NOT take an affiliate URL — the extension
 *     opens Shopee's own generic cart page, never the affiliate link, and
 *     the admin manually selects the item and opens Discount Detail
 *     themselves (task section 4: no automated add-to-cart/select/
 *     voucher/checkout).
 *   - the result timeout is much longer, matching the extension's own
 *     ~90s cart-capture poll budget (src/cart-capture-session.js) — this
 *     requires real manual interaction, not just page rendering.
 */

import { useCallback, useEffect, useRef, useState } from "react";

const PAGE_MESSAGE_SOURCE = "cheapskit-admin";
const EXTENSION_MESSAGE_SOURCE = "cheapskit-extension";

const ACK_TIMEOUT_MS = 1800;
/** Backstop only — the extension's own poll budget (~90s, src/cart-capture-session.js) always resolves well before this. */
const RESULT_TIMEOUT_MS = 100_000;

export interface CapturedCartFacts {
  subtotal: number | null;
  productDiscount: number | null;
  voucherDiscount: number | null;
  saved: number | null;
  totalAmount: number | null;
  payableSelectedCount: number;
  quantity: number | null;
  itemShopId: string | null;
  itemItemId: string | null;
}

export const CART_CAPTURE_FAILURE_REASONS = ["CART_EXTENSION_NOT_FOUND", "CART_CAPTURE_TIMEOUT", "CART_CAPTURE_IDENTITY_MISMATCH"] as const;
export type ShopeeCartCaptureFailureReason = (typeof CART_CAPTURE_FAILURE_REASONS)[number];

function isCartCaptureFailureReason(value: unknown): value is ShopeeCartCaptureFailureReason {
  return typeof value === "string" && (CART_CAPTURE_FAILURE_REASONS as readonly string[]).includes(value);
}

export type ShopeeCartCaptureState =
  | { phase: "idle" }
  | { phase: "waiting" }
  | { phase: "captured"; facts: CapturedCartFacts }
  | { phase: "failed"; reason: ShopeeCartCaptureFailureReason };

interface IncomingCartCaptureMessage {
  source?: unknown;
  type?: unknown;
  captureId?: unknown;
  status?: unknown;
  facts?: unknown;
}

export function useShopeeCartCapture() {
  const [state, setState] = useState<ShopeeCartCaptureState>({ phase: "idle" });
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

      const data = event.data as IncomingCartCaptureMessage | null;

      if (!data || data.source !== EXTENSION_MESSAGE_SOURCE || typeof data.captureId !== "string") {
        return;
      }

      if (!captureIdRef.current || data.captureId !== captureIdRef.current) {
        return;
      }

      if (data.type === "CHEAPSKIT_SHOPEE_CART_CAPTURE_ACK") {
        if (ackTimerRef.current) {
          clearTimeout(ackTimerRef.current);
          ackTimerRef.current = null;
        }

        resultTimerRef.current = setTimeout(() => {
          captureIdRef.current = null;
          setState({ phase: "failed", reason: "CART_CAPTURE_TIMEOUT" });
        }, RESULT_TIMEOUT_MS);

        return;
      }

      if (data.type === "CHEAPSKIT_SHOPEE_CART_CAPTURE_RESULT") {
        clearTimers();
        captureIdRef.current = null;

        if (data.status === "ok") {
          setState({ phase: "captured", facts: data.facts as CapturedCartFacts });

          return;
        }

        setState({ phase: "failed", reason: isCartCaptureFailureReason(data.status) ? data.status : "CART_CAPTURE_TIMEOUT" });
      }
    }

    window.addEventListener("message", handleMessage);

    return () => {
      window.removeEventListener("message", handleMessage);
    };
  }, [clearTimers]);

  useEffect(() => clearTimers, [clearTimers]);

  const startCartCapture = useCallback(
    (shopId: string, itemId: string) => {
      clearTimers();

      const captureId = crypto.randomUUID();

      captureIdRef.current = captureId;
      setState({ phase: "waiting" });

      window.postMessage(
        { source: PAGE_MESSAGE_SOURCE, type: "CHEAPSKIT_SHOPEE_CART_CAPTURE_START", captureId, shopId, itemId },
        window.location.origin
      );

      ackTimerRef.current = setTimeout(() => {
        if (captureIdRef.current === captureId) {
          captureIdRef.current = null;
          setState({ phase: "failed", reason: "CART_EXTENSION_NOT_FOUND" });
        }
      }, ACK_TIMEOUT_MS);
    },
    [clearTimers]
  );

  const reset = useCallback(() => {
    clearTimers();
    captureIdRef.current = null;
    setState({ phase: "idle" });
  }, [clearTimers]);

  return { state, startCartCapture, reset };
}
