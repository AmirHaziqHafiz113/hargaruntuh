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
 *
 * -----------------------------------------------------------------------------
 * Automatic Price Breakdown reveal (task Part 2)
 * -----------------------------------------------------------------------------
 * Once the normal product facts (title/price/availability/image) are
 * ready, this module ALSO tries to obtain the Price Breakdown popup
 * automatically, in strict priority order, all within the SAME overall
 * capture budget (never a separate/unbounded wait):
 *
 *   1. Read without interaction (extractShopeePriceBreakdown itself tries
 *      an already-visible OR product-scoped-hidden popup first) — if that
 *      already succeeds, done, no hover needed at all.
 *   2. Otherwise, locate the exact price-breakdown trigger
 *      (findPriceBreakdownTrigger) and dispatch ONE bounded hover
 *      (dispatchHoverReveal) — never more than once per content-script
 *      instance (`breakdownRevealAttempted`, task section 9).
 *   3. Poll for the popup to materialize for a short bounded period
 *      (DEFAULT_BREAKDOWN_REVEAL_WAIT_MS, task section 5) — never beyond
 *      the overall capture budget.
 *   4. If no trigger was found, or the popup never appears within the
 *      bounded wait, the capture still finalizes as `ok` WITHOUT a
 *      priceBreakdown (task section 11) — this can never turn into
 *      CAPTURE_TIMEOUT on its own.
 *
 * `decideCaptureTick` stays pure (no chrome.* access, no console output):
 * the `breakdownRevealAttempted`/`breakdownRevealAttemptedAtMs` state is
 * owned by the CALLER (content/shopee-capture.js) across ticks, exactly
 * like `elapsedMs` itself already is — this keeps every branch here
 * testable with a plain object in, plain object out.
 *
 * -----------------------------------------------------------------------------
 * Two capture modes (task: "extend capture to support two modes")
 * -----------------------------------------------------------------------------
 *   VERIFIED_IDENTITY_CAPTURE — `expected.shopId`/`expected.itemId` are
 *     known non-null strings (the server already resolved identity before
 *     opening the tab). A page whose OWN identity resolves to a DIFFERENT
 *     shopId/itemId is refused as CAPTURE_IDENTITY_MISMATCH — unchanged
 *     behaviour.
 *
 *   DISCOVER_IDENTITY_CAPTURE — `expected.shopId`/`expected.itemId` are
 *     both `null` (the server could not resolve identity from its own
 *     redirect-following at all; see analyze.ts's BROWSER_RESOLUTION_REQUIRED).
 *     There is nothing to mismatch against — the FIRST recognised product
 *     identity the browser's own navigation/SPA settles on becomes the
 *     ground truth from that tick onward, exactly as if it had been known
 *     from the start. A category/search/store page never produces a
 *     recognised identity at all (task section 4), so it is handled by the
 *     EXISTING `!identity` grace-period path below — never mistaken for a
 *     product.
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
import { dispatchHoverReveal, findPriceBreakdownTrigger } from "./price-breakdown-reveal.js";

/** Grace period to let a Shopee SPA settle its own client-side route before concluding the page isn't a product page at all. Part of, not additional to, the overall poll budget. */
export const UNSUPPORTED_PAGE_GRACE_MS = 1500;

/** Default overall capture budget — "wait a short bounded period... maximum ~10 seconds" (task section 4). Every breakdown-reveal wait below stays strictly inside this same clock. */
export const DEFAULT_CAPTURE_BUDGET_MS = 10_000;

/** Bounded wait for the Price Breakdown popup to materialize after a hover reveal attempt (task Part 2 section 5: "poll every ~100-200ms, maximum ~2 seconds"). */
export const DEFAULT_BREAKDOWN_REVEAL_WAIT_MS = 2000;

/**
 * True only for a well-formed, non-expired active session — the single
 * gate `runCaptureTick` checks before doing anything else at all. Accepts
 * EITHER known-identity sessions (both shopId/itemId non-empty strings —
 * VERIFIED_IDENTITY_CAPTURE) OR discover-identity sessions (both `null` —
 * DISCOVER_IDENTITY_CAPTURE); never a mix of one known and one missing.
 */
export function hasActiveCaptureSession(session) {
  if (!session || typeof session.captureId !== "string" || session.captureId.length === 0) {
    return false;
  }

  const hasKnownIdentity = typeof session.shopId === "string" && session.shopId.length > 0 && typeof session.itemId === "string" && session.itemId.length > 0;
  const isDiscoverIdentity = session.shopId === null && session.itemId === null;

  return hasKnownIdentity || isDiscoverIdentity;
}

function buildFacts(extractionFacts, identity, locationHref, priceBreakdownFacts) {
  return {
    ...extractionFacts,
    shopId: identity.shopId,
    itemId: identity.itemId,
    canonicalUrl: locationHref,
    ...(priceBreakdownFacts ? { priceBreakdown: priceBreakdownFacts } : {}),
  };
}

/**
 * One poll tick's decision, GIVEN an already-confirmed active session.
 * Never called directly by the content script — see runCaptureTick.
 */
export function decideCaptureTick({
  expected,
  locationHref,
  doc,
  elapsedMs,
  budgetMs = DEFAULT_CAPTURE_BUDGET_MS,
  breakdownRevealAttempted = false,
  breakdownRevealAttemptedAtMs = null,
  breakdownWaitBudgetMs = DEFAULT_BREAKDOWN_REVEAL_WAIT_MS,
}) {
  const identity = extractShopeeIdentityFromUrl(locationHref);
  // DISCOVER_IDENTITY_CAPTURE: nothing was known ahead of time, so there is
  // nothing to mismatch against — the first identity the browser's own
  // navigation settles on becomes the ground truth (see this module's own
  // "Two capture modes" doc above).
  const isDiscoverIdentityCapture = expected.shopId === null && expected.itemId === null;

  // Section 5: "This is critical" — checked BEFORE any extraction attempt,
  // and as soon as identity is knowable at all, never waiting out the full
  // budget on a page that has already proven itself to be the wrong product.
  if (identity && !isDiscoverIdentityCapture && (identity.shopId !== expected.shopId || identity.itemId !== expected.itemId)) {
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
    const existingBreakdown = extractShopeePriceBreakdown(doc);

    if (existingBreakdown.ready) {
      return {
        status: "ok",
        breakdownDiagnostic: breakdownRevealAttempted ? "popup_found_after_hover" : "found_existing",
        facts: buildFacts(extraction.facts, identity, locationHref, existingBreakdown.facts),
      };
    }

    if (!breakdownRevealAttempted) {
      // First (and only) reveal attempt for this content-script instance
      // (task section 9) — whether or not a trigger is actually found, we
      // never try again on a later tick.
      let trigger = null;

      try {
        trigger = findPriceBreakdownTrigger(doc, extraction.facts.currentPrice);
      } catch {
        trigger = null;
      }

      if (!trigger) {
        return {
          status: "ok",
          breakdownDiagnostic: "unavailable_no_trigger",
          facts: buildFacts(extraction.facts, identity, locationHref, null),
        };
      }

      try {
        dispatchHoverReveal(trigger);
      } catch {
        // A hover that fails to dispatch is exactly the same as "nothing
        // happened" — never lets a DOM quirk break the capture itself.
      }

      return {
        status: "pending",
        breakdownRevealAttempted: true,
        breakdownRevealAttemptedAtMs: elapsedMs,
        breakdownDiagnostic: "trigger_found_hover_dispatched",
      };
    }

    // Already attempted once — bounded wait for the popup to materialize,
    // never exceeding the overall capture budget even if the 2s sub-budget
    // has not yet elapsed (task section 11: never fail JUST because the
    // breakdown reveal didn't work).
    const waitedMs = elapsedMs - (breakdownRevealAttemptedAtMs ?? elapsedMs);

    if (waitedMs < breakdownWaitBudgetMs && elapsedMs < budgetMs) {
      return { status: "pending", breakdownRevealAttempted: true, breakdownRevealAttemptedAtMs };
    }

    return {
      status: "ok",
      breakdownDiagnostic: "unavailable_timeout",
      facts: buildFacts(extraction.facts, identity, locationHref, null),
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
    breakdownRevealAttempted: context.breakdownRevealAttempted,
    breakdownRevealAttemptedAtMs: context.breakdownRevealAttemptedAtMs,
    breakdownWaitBudgetMs: context.breakdownWaitBudgetMs,
  });
}
