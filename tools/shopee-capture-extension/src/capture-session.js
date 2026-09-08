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

/**
 * THE authoritative overall capture deadline (bulk-queue production fix,
 * task Part 7: "one authoritative bounded capture deadline"). Every
 * breakdown-reveal wait, and the CAPTURE_INCOMPLETE retry loop below, stays
 * strictly inside this same clock — nothing here ever waits longer.
 *
 * Raised from the original 10s: that budget was tuned against a FOREGROUND
 * tab (opened and watched directly by the admin), which loads promptly. A
 * background bulk-queue tab (`active: false`) can be measurably slower to
 * hydrate — Chrome deprioritizes an inactive tab's rendering/network work —
 * so the same 10s window was closing out capture (as CAPTURE_INCOMPLETE)
 * before a background tab had genuinely finished loading. 45s gives a
 * throttled background tab real room while still being a bounded, finite
 * deadline — never an unbounded wait.
 *
 * The admin's own RESULT_TIMEOUT_MS backstop (useShopeeCapture.ts) is kept
 * deliberately LARGER than this value with a safety margin, so it never
 * races ahead of — and sends CAPTURE_ABORT while — this extension-side
 * deadline is still legitimately running (task Part 7: "do not have
 * competing timers"). This constant is the one both sides are tuned around;
 * keep them in sync if either changes.
 */
export const CAPTURE_OPERATION_TIMEOUT_MS = 45_000;

/** Bounded wait for the Price Breakdown popup to materialize after a hover reveal attempt (task Part 2 section 5: "poll every ~100-200ms, maximum ~2 seconds"). */
export const DEFAULT_BREAKDOWN_REVEAL_WAIT_MS = 2000;

/**
 * Cross-item worker-tab race fix (production bug: "second item alternates
 * between succeeding and failing with CAPTURE_IDENTITY_MISMATCH; retry
 * always fixes it").
 *
 * Root cause: `decideCaptureTick`'s identity-mismatch check used to be the
 * ONLY terminal branch in this whole function with no deadline gate at
 * all — it failed the capture on the very first tick the moment
 * `extractShopeeIdentityFromUrl(locationHref)` returned ANY non-null
 * identity that didn't match `expected`. The bulk queue REUSES one worker
 * tab across every item (`chrome.tabs.update(workerTabId, {url})`,
 * background.js) — navigating it straight from the PREVIOUS item's already-
 * hydrated product page to the NEXT item's affiliate short link. During the
 * brief window right after that navigation starts — an intermediate
 * redirect hop, or Shopee's own client-side router still settling — the tab
 * can transiently present identity signals that don't yet match the NEW
 * item's expected identity, even though the affiliate link is completely
 * valid and resolves correctly a moment later (exactly why a manual Retry —
 * which just re-runs the same navigation — always fixed it: the race
 * doesn't always lose).
 *
 * The fix mirrors the EXACT pattern already used for CAPTURE_INCOMPLETE/
 * CAPTURE_TIMEOUT below: a mismatch is no longer instantly terminal. It
 * stays `pending` (retried on the next poll tick, same session, same
 * capture) until it has been CONSISTENTLY observed for
 * IDENTITY_MISMATCH_SETTLE_MS — a short, bounded sub-window, deliberately
 * much smaller than the full CAPTURE_OPERATION_TIMEOUT_MS budget so a
 * genuinely wrong product (a real affiliate-link/resolution bug) still
 * fails fast rather than waiting out the whole 45s. Genuine identity
 * protection is never weakened: a mismatch that never resolves still
 * becomes terminal, just not on tick one.
 */
export const IDENTITY_MISMATCH_SETTLE_MS = 5000;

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

/**
 * Deterministic, conservative Shopee login/verification-wall detection
 * (task Part 6: "only return LOGIN_REQUIRED when there is actual
 * deterministic evidence... do not infer login requirement from generic
 * incomplete extraction"). A URL-path check only — never inferred from a
 * missing/ambiguous DOM read, which is exactly the over-aggressive
 * behaviour this fix corrects (see CAPTURE_INCOMPLETE handling below).
 *
 * Deliberately narrow: an unrecognised blocking page still falls through to
 * CAPTURE_INCOMPLETE/CAPTURE_TIMEOUT (retried, then a transient queue
 * failure) rather than being guessed as a login wall. Extend this list only
 * once a genuinely new Shopee login/security URL pattern is confirmed from
 * production diagnostics (task Part 10's stage log is what would surface
 * that).
 */
const LOGIN_WALL_PATH_PATTERNS = [/^\/buyer\/login\b/i, /^\/verify\//i];

export function isShopeeLoginPage(locationHref) {
  try {
    const { pathname } = new URL(locationHref);

    return LOGIN_WALL_PATH_PATTERNS.some((pattern) => pattern.test(pathname));
  } catch {
    return false;
  }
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
  budgetMs = CAPTURE_OPERATION_TIMEOUT_MS,
  breakdownRevealAttempted = false,
  breakdownRevealAttemptedAtMs = null,
  breakdownWaitBudgetMs = DEFAULT_BREAKDOWN_REVEAL_WAIT_MS,
  identityMismatchFirstSeenAtMs = null,
  identityMismatchSettleMs = IDENTITY_MISMATCH_SETTLE_MS,
}) {
  // Checked FIRST, before identity/extraction — a login/verification wall
  // can appear at any point in an affiliate redirect chain, on a URL shape
  // that would otherwise just look like "not a product page yet."
  if (isShopeeLoginPage(locationHref)) {
    return { status: "CAPTURE_LOGIN_REQUIRED" };
  }

  const identity = extractShopeeIdentityFromUrl(locationHref);
  // DISCOVER_IDENTITY_CAPTURE: nothing was known ahead of time, so there is
  // nothing to mismatch against — the first identity the browser's own
  // navigation settles on becomes the ground truth (see this module's own
  // "Two capture modes" doc above).
  const isDiscoverIdentityCapture = expected.shopId === null && expected.itemId === null;

  // Section 5: identity protection is never skipped, but — cross-item
  // worker-tab race fix — it is no longer instantly terminal either. See
  // IDENTITY_MISMATCH_SETTLE_MS's own doc above for why: a reused worker
  // tab can transiently show stale/transitional identity signals right
  // after being navigated to a new item. Bounded-retry within THIS same
  // capture session/tab until either the mismatch resolves (falls through
  // to normal extraction below) or the settle window/full budget elapses.
  if (identity && !isDiscoverIdentityCapture && (identity.shopId !== expected.shopId || identity.itemId !== expected.itemId)) {
    const firstSeenAtMs = identityMismatchFirstSeenAtMs ?? elapsedMs;
    const settledOut = elapsedMs - firstSeenAtMs >= identityMismatchSettleMs || elapsedMs >= budgetMs;

    if (!settledOut) {
      return { status: "pending", identityMismatchFirstSeenAtMs: firstSeenAtMs, mismatchDiagnostic: "IDENTITY_MISMATCH_RETRY" };
    }

    // Diagnostic only (task section 1: "actualShopId, actualItemId") — the
    // page's own identity was already extracted above to make this
    // decision; reporting it back alongside the terminal status lets the
    // caller compare expected vs. actual without changing how or when the
    // mismatch is decided.
    return { status: "CAPTURE_IDENTITY_MISMATCH", actualShopId: identity.shopId, actualItemId: identity.itemId };
  }

  if (!identity) {
    return elapsedMs >= UNSUPPORTED_PAGE_GRACE_MS ? { status: "CAPTURE_UNSUPPORTED_PAGE" } : { status: "pending" };
  }

  const extraction = extractShopeeProductFacts(doc);

  // Production bug fix (task Part 6): this used to terminate IMMEDIATELY —
  // on the very first tick, often well under a second in — the moment
  // extraction saw enough of the DOM to attempt a read but couldn't yet
  // resolve one confident price (e.g. a variant selector Shopee's own JS
  // hasn't finished auto-selecting a default for). That condition is
  // exactly the kind of thing that resolves itself as hydration finishes —
  // especially likely on a background, deprioritized tab — so it is now
  // treated the SAME as "not ready at all" below: keep polling, and only
  // report CAPTURE_INCOMPLETE once the authoritative deadline is reached
  // with the ambiguity still unresolved. Never inferred as LOGIN_REQUIRED —
  // see isShopeeLoginPage's own doc for why that needs separate, genuine
  // evidence.
  if (extraction.ready && extraction.incomplete) {
    return elapsedMs >= budgetMs ? { status: "CAPTURE_INCOMPLETE", reason: extraction.reason } : { status: "pending" };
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
    identityMismatchFirstSeenAtMs: context.identityMismatchFirstSeenAtMs,
  });
}
