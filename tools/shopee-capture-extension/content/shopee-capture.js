/* global chrome */

/**
 * Shopee-tab content script — thin browser glue around the pure,
 * unit-tested logic in ../src/{identity,extract,capture-session,bootstrap}.js.
 *
 * MUST be a classic (non-module) script: Manifest V3's `content_scripts`
 * manifest key has NO `"type": "module"` option — that key only exists for
 * the BACKGROUND service worker (see background.js's own doc). An earlier
 * version of this file used a top-level `import` statement while declaring
 * `"type": "module"` on this content-script entry; Chrome silently ignored
 * the unrecognised key, injected this file as an ordinary classic script,
 * and its `import` threw `Uncaught SyntaxError: Cannot use import
 * statement outside a module` immediately — meaning this script never ran
 * AT ALL. That is the confirmed root cause of every production
 * CAPTURE_TIMEOUT: the admin-bridge ack (a separate, import-free classic
 * script) always worked, but nothing on the Shopee tab side ever executed
 * to query a session, poll the page, or report a result.
 *
 * The fix: stay a classic script, and load the real ES modules with a
 * DYNAMIC `import()` of their `chrome.runtime.getURL(...)` address — this
 * works from any script (module or not) per the JS spec, and is Chrome's
 * documented mechanism for a content script to use extension-packaged ES
 * modules. Every file it (transitively) loads is declared in
 * `web_accessible_resources`, scoped to Shopee page matches only (see
 * manifest.json).
 */

const LOG_PREFIX = "[cheapskit-shopee-capture]";
const TRANSITION_LOG_PREFIX = "[shopee-worker-transition]";

function log(...args) {
  console.log(LOG_PREFIX, ...args);
}

/** First 8 chars only — enough to correlate log lines for one capture without logging anything sensitive. */
function shortId(id) {
  return typeof id === "string" && id.length > 0 ? id.slice(0, 8) : "unknown";
}

/**
 * Bounded, safe production diagnostics (task Part 10) — a session id
 * (shortened) and a named stage, NEVER the affiliate URL, page HTML,
 * cookies, or any account data. `extra` is for small, safe scalars only
 * (attempt numbers, outcome/status names).
 */
function logStage(session, stage, extra = "") {
  log(`session=${shortId(session.captureId)} stage=${stage}${extra ? " " + extra : ""}`);
}

/**
 * Diagnostics-only (task: "if the fallback still fails, add diagnostics —
 * do not bypass Shopee protections, do not add anti-bot workarounds"). Logs
 * only lifecycle/rendering signals never used to make any capture decision
 * — `decideCaptureTick` (capture-session.js) is the sole source of truth
 * for readiness/terminal status. Never the page's HTML, cookies, or any
 * account data; `stage` is the Shopee URL's PATH ONLY (no query string —
 * affiliate tracking params never touch a log line).
 */
function logVisibilityDiagnostic(session, label) {
  logStage(
    session,
    "VISIBILITY_DIAGNOSTIC",
    `label=${label} visibilityState=${document.visibilityState} hidden=${document.hidden} hasFocus=${document.hasFocus()} urlPath=${window.location.pathname}`
  );
}

/**
 * Cross-item worker-tab transition diagnostics (production bug: alternating
 * CAPTURE_IDENTITY_MISMATCH on a reused worker tab) — same field vocabulary
 * as background.js's own logTransition (toItem/nextSession here, since this
 * is logged from the CURRENT session's own content-script instance, which
 * has no visibility into whatever item/session preceded it on this tab).
 */
function logTransitionStage(session, stage) {
  console.log(TRANSITION_LOG_PREFIX, `stage=${stage} toItem=${shortId(session.queueItemId)} nextSession=${shortId(session.captureId)}`);
}

function sendMessage(message) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(message, (response) => {
      resolve(chrome.runtime.lastError ? null : response);
    });
  });
}

async function loadModules() {
  const [bootstrap, captureSession] = await Promise.all([
    import(chrome.runtime.getURL("src/bootstrap.js")),
    import(chrome.runtime.getURL("src/capture-session.js")),
  ]);

  return { ...bootstrap, ...captureSession };
}

/**
 * Logs the exact tags task Part 2 section 10 asks for — never the affiliate
 * URL, HTML, cookies, tokens, or account data, just a lifecycle breadcrumb
 * naming which phase of the automatic Price Breakdown reveal just happened.
 */
function logBreakdownDiagnostic(tag) {
  switch (tag) {
    case "found_existing":
      log("price_breakdown_search");
      log("price_breakdown_found_existing");

      return;
    case "popup_found_after_hover":
      log("price_breakdown_popup_found");

      return;
    case "trigger_found_hover_dispatched":
      log("price_breakdown_search");
      log("price_breakdown_trigger_found");
      log("price_breakdown_hover_dispatched");

      return;
    case "unavailable_no_trigger":
      log("price_breakdown_search");
      log("price_breakdown_unavailable");

      return;
    case "unavailable_timeout":
      log("price_breakdown_unavailable");
  }
}

async function main() {
  log("content_script_loaded");

  const { findActiveSessionWithRetry, startCaptureLoop, runCaptureTick, CAPTURE_OPERATION_TIMEOUT_MS } = await loadModules();

  log("session_lookup_start");

  const session = await findActiveSessionWithRetry({ sendMessage });

  if (!session) {
    log("session_missing");

    return;
  }

  log("session_found");
  logStage(session, "CONTENT_SCRIPT_READY");
  logTransitionStage(session, "READY");
  logVisibilityDiagnostic(session, "ready");

  let pollAttempt = 0;
  let lastLoggedStage = null;
  // Owned here, across ticks — decideCaptureTick stays pure, and threads
  // these straight through so it never re-attempts a hover on a later tick
  // (task section 9: "one bounded reveal attempt").
  let breakdownRevealAttempted = false;
  let breakdownRevealAttemptedAtMs = null;
  // Cross-item worker-tab race fix (production bug: alternating
  // CAPTURE_IDENTITY_MISMATCH on a reused worker tab) — owned here, across
  // ticks, exactly like the breakdown-reveal state above: a FRESH `main()`
  // execution (this variable's own declaration) runs for every new
  // navigation, so this can never leak from one queue item's page into the
  // next (see capture-session.js's IDENTITY_MISMATCH_SETTLE_MS doc).
  let identityMismatchFirstSeenAtMs = null;
  let mismatchRetryLogged = false;

  startCaptureLoop({
    session,
    now: Date.now,
    decide: (elapsedMs) => {
      pollAttempt += 1;
      log("poll_tick", "attempt=" + pollAttempt);

      if (pollAttempt === 1) {
        log("identity_check");
        log("poll_start");
        logStage(session, "CAPTURE_STARTED", "attempt=" + pollAttempt);
      }

      const decision = runCaptureTick(
        { captureId: session.captureId, shopId: session.shopId, itemId: session.itemId },
        {
          locationHref: window.location.href,
          doc: document,
          elapsedMs,
          budgetMs: CAPTURE_OPERATION_TIMEOUT_MS,
          breakdownRevealAttempted,
          breakdownRevealAttemptedAtMs,
          identityMismatchFirstSeenAtMs,
        }
      );

      if (decision && decision.status === "pending" && decision.identityMismatchFirstSeenAtMs !== undefined) {
        identityMismatchFirstSeenAtMs = decision.identityMismatchFirstSeenAtMs;

        // Logged once per content-script instance, not every 400ms tick —
        // same bounded-logging posture as CAPTURE_INCOMPLETE_RETRY below.
        if (!mismatchRetryLogged) {
          mismatchRetryLogged = true;
          logStage(session, "IDENTITY_MISMATCH_RETRY", "attempt=" + pollAttempt);
          logTransitionStage(session, "IDENTITY_MISMATCH_RETRY");
        }
      }

      if (decision && decision.status === "pending" && decision.breakdownRevealAttempted) {
        breakdownRevealAttempted = true;
        breakdownRevealAttemptedAtMs = decision.breakdownRevealAttemptedAtMs ?? breakdownRevealAttemptedAtMs;
      }

      if (decision && decision.breakdownDiagnostic) {
        logBreakdownDiagnostic(decision.breakdownDiagnostic);
      }

      // "Retrying" (task Part 10's CAPTURE_INCOMPLETE_RETRY stage) is only
      // ever true of a genuinely PENDING tick — by the time decideCaptureTick
      // returns a terminal CAPTURE_INCOMPLETE, the deadline has already been
      // reached and no further retry happens (see capture-session.js's own
      // doc on this fix). Logged at most once per distinct extraction
      // outcome, not every single 400ms tick, to keep this bounded.
      if (decision && decision.status === "pending" && lastLoggedStage !== "CAPTURE_INCOMPLETE_RETRY") {
        lastLoggedStage = "CAPTURE_INCOMPLETE_RETRY";
        logStage(session, "CAPTURE_INCOMPLETE_RETRY", "attempt=" + pollAttempt);
      }

      return decision;
    },
    onTerminal: (decision) => {
      logVisibilityDiagnostic(session, "terminal_" + decision.status.toLowerCase());

      if (decision.status === "ok") {
        log("capture_success");
        // Lifecycle state only — no page text, no HTML, no account info.
        log("availability_result=" + decision.facts.availability);
        logStage(session, "CAPTURE_SUCCESS", "attempt=" + pollAttempt);
        logTransitionStage(session, "CAPTURE_SUCCESS");
        chrome.runtime.sendMessage({ type: "CAPTURE_RESULT", captureId: session.captureId, status: "ok", facts: decision.facts });

        return;
      }

      if (decision.status === "CAPTURE_INCOMPLETE") {
        log("capture_incomplete");
        logStage(session, "TIMEOUT", "outcome=CAPTURE_INCOMPLETE attempt=" + pollAttempt);
      } else if (decision.status === "CAPTURE_TIMEOUT") {
        log("capture_timeout");
        logStage(session, "TIMEOUT", "outcome=CAPTURE_TIMEOUT attempt=" + pollAttempt);
      } else if (decision.status === "CAPTURE_LOGIN_REQUIRED") {
        log("capture_login_required");
        logStage(session, "LOGIN_REQUIRED", "attempt=" + pollAttempt);
      } else {
        log("capture_" + decision.status.toLowerCase());
        logStage(session, decision.status, "attempt=" + pollAttempt);
      }

      chrome.runtime.sendMessage({
        type: "CAPTURE_RESULT",
        captureId: session.captureId,
        status: decision.status,
        // Diagnostic only (task section 1) — only ever populated for
        // CAPTURE_IDENTITY_MISMATCH (see capture-session.js); undefined for
        // every other failure status, same as the existing `facts` field
        // above which is also only present for a successful capture.
        actualShopId: decision.actualShopId,
        actualItemId: decision.actualItemId,
      });
    },
  });
}

main();
