/**
 * Pure cart-capture decision logic — the cart-page counterpart to
 * capture-session.js. Ties extractShopeeCartFacts (cart-extract.js) into
 * one per-tick decision, refusing to do anything at all without an active,
 * user-initiated cart-capture session (same "no active context -> extension
 * does nothing" contract as product capture).
 *
 * Uses a much longer poll budget than product capture: capturing the
 * Discount Detail breakdown requires REAL manual admin interaction (select
 * the item in cart, open the panel), not just waiting for an SPA to
 * render — see task section 5.
 */

import { extractShopeeCartFacts } from "./cart-extract.js";

/** ~90 seconds — enough time for the admin to select the item and open Discount Detail manually. */
export const DEFAULT_CART_CAPTURE_BUDGET_MS = 90_000;

export function hasActiveCartCaptureSession(session) {
  return !!session && typeof session.captureId === "string" && session.captureId.length > 0;
}

/**
 * One poll tick's decision, given an already-confirmed active session.
 * `expected` (shopId/itemId) is optional — a cart capture only cross-checks
 * identity when the row happened to expose one (task section 6: "where
 * identity is obtainable"); when it didn't, this never blocks on identity
 * alone, matching the "MISSING is not itself an error" behavior the server
 * (analyze-cart-captured.ts) applies too.
 */
export function decideCartCaptureTick({ expected, doc, elapsedMs, budgetMs = DEFAULT_CART_CAPTURE_BUDGET_MS }) {
  const extraction = extractShopeeCartFacts(doc);

  if (extraction.ready) {
    const { itemShopId, itemItemId } = extraction.facts;

    if (expected && itemShopId && itemItemId && (itemShopId !== expected.shopId || itemItemId !== expected.itemId)) {
      return { status: "CART_CAPTURE_IDENTITY_MISMATCH" };
    }

    return { status: "ok", facts: extraction.facts };
  }

  return elapsedMs >= budgetMs ? { status: "CART_CAPTURE_TIMEOUT" } : { status: "pending" };
}

/** The content script's real entry point for every poll tick — mirrors runCaptureTick's own "do nothing without an active session" contract. */
export function runCartCaptureTick(session, context) {
  if (!hasActiveCartCaptureSession(session)) {
    return null;
  }

  return decideCartCaptureTick({
    expected: session.shopId && session.itemId ? { shopId: session.shopId, itemId: session.itemId } : null,
    doc: context.doc,
    elapsedMs: context.elapsedMs,
    budgetMs: context.budgetMs,
  });
}
