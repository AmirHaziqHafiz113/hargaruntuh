/**
 * Pure capture-session decision logic — the part of shopee-capture.js's
 * behaviour that can be unit tested without a real browser tab/timer.
 *
 * `runCaptureTick` is the ONE entry point the real content script calls on
 * every poll tick: it refuses to do anything at all unless there is an
 * ACTIVE, user-initiated capture session for this exact tab (task sections
 * 16 N/O/P: "no active capture context -> extension does nothing",
 * "arbitrary Shopee browsing -> extension does not capture/upload
 * anything", "only user-initiated capture session activates extraction").
 * There is no code path in this module that reads the page or reports
 * anything without a session already having been supplied by the caller.
 */

// Explicit ".js" extensions are required here — not a style choice.
// Browser ES module resolution (unlike Node/Vite's test resolution) does
// NOT append an extension to an extensionless relative specifier; this
// file is loaded for real via a browser `import()` from
// content/shopee-capture.js, so an extensionless specifier here would
// throw a module-resolution error at runtime despite working fine under
// vitest.
import { extractShopeeProductFacts } from "./extract.js";
import { extractShopeeIdentityFromUrl } from "./identity.js";
import { extractShopeePriceBreakdown } from "./price-breakdown-extract.js";

/** Grace period to let a Shopee SPA settle its own client-side route before concluding the page isn't a product page at all. Part of, not additional to, the overall poll budget. */
export const UNSUPPORTED_PAGE_GRACE_MS = 1500;

/** Default overall capture budget — "wait a short bounded period... maximum ~10 seconds" (task section 4). */
export const DEFAULT_CAPTURE_BUDGET_MS = 10_000;

/**
 * True only for a well-formed, non-expired active session — the single
 * gate `runCaptureTick` checks before doing anything else at all.
 */
export function hasActiveCaptureSession(session) {
  return (
    !!session &&
    typeof session.captureId === "string" &&
    session.captureId.length > 0 &&
    typeof session.shopId === "string" &&
    typeof session.itemId === "string"
  );
}

/**
 * One poll tick's decision, GIVEN an already-confirmed active session.
 * Never called directly by the content script — see runCaptureTick.
 */
export function decideCaptureTick({ expected, locationHref, doc, elapsedMs, budgetMs = DEFAULT_CAPTURE_BUDGET_MS }) {
  const identity = extractShopeeIdentityFromUrl(locationHref);

  // Section 5: "This is critical" — checked BEFORE any extraction attempt,
  // and as soon as identity is knowable at all, never waiting out the full
  // budget on a page that has already proven itself to be the wrong product.
  if (identity && (identity.shopId !== expected.shopId || identity.itemId !== expected.itemId)) {
    return { status: "CAPTURE_IDENTITY_MISMATCH" };
  }

  if (!identity) {
    return elapsedMs >= UNSUPPORTED_PAGE_GRACE_MS ? { status: "CAPTURE_UNSUPPORTED_PAGE" } : { status: "pending" };
  }

  const extraction = extractShopeeProductFacts(doc);

  if (extraction.ready && extraction.incomplete) {
    return { status: "CAPTURE_INCOMPLETE", reason: extraction.reason };
  }

  if (extraction.ready) {
    // Best-effort, additive only: the Price Breakdown popup may not be
    // open/rendered on this exact tick — when it isn't, `priceBreakdown` is
    // simply omitted, never blocking or delaying the rest of a successful
    // product capture (task Part A: "keep normal product capture" working
    // exactly as before).
    const priceBreakdown = extractShopeePriceBreakdown(doc);

    return {
      status: "ok",
      facts: {
        ...extraction.facts,
        shopId: identity.shopId,
        itemId: identity.itemId,
        canonicalUrl: locationHref,
        ...(priceBreakdown.ready ? { priceBreakdown: priceBreakdown.facts } : {}),
      },
    };
  }

  return elapsedMs >= budgetMs ? { status: "CAPTURE_TIMEOUT" } : { status: "pending" };
}

/**
 * The content script's real entry point for every poll tick. Returns
 * `null` — meaning "do absolutely nothing, not even look at the page" —
 * whenever there is no active capture session, regardless of what page
 * this is. Only when a session IS active does this delegate to
 * decideCaptureTick at all.
 */
export function runCaptureTick(session, context) {
  if (!hasActiveCaptureSession(session)) {
    return null;
  }

  return decideCaptureTick({
    expected: { shopId: session.shopId, itemId: session.itemId },
    locationHref: context.locationHref,
    doc: context.doc,
    elapsedMs: context.elapsedMs,
    budgetMs: context.budgetMs,
  });
}
