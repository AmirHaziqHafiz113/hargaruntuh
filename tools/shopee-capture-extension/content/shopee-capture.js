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
 * modules. The three files it loads are declared in `web_accessible_resources`,
 * scoped to Shopee page matches only (see manifest.json).
 */

const LOG_PREFIX = "[cheapskit-shopee-capture]";

function log(...args) {
  console.log(LOG_PREFIX, ...args);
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

async function main() {
  log("content_script_loaded");

  const { findActiveSessionWithRetry, startCaptureLoop, runCaptureTick, DEFAULT_CAPTURE_BUDGET_MS } = await loadModules();

  log("session_lookup_start");

  const session = await findActiveSessionWithRetry({ sendMessage });

  if (!session) {
    log("session_missing");

    return;
  }

  log("session_found");

  let pollAttempt = 0;

  startCaptureLoop({
    session,
    now: Date.now,
    decide: (elapsedMs) => {
      pollAttempt += 1;
      log("poll_tick", "attempt=" + pollAttempt);

      if (pollAttempt === 1) {
        log("identity_check");
        log("poll_start");
      }

      return runCaptureTick(
        { captureId: session.captureId, shopId: session.shopId, itemId: session.itemId },
        { locationHref: window.location.href, doc: document, elapsedMs, budgetMs: DEFAULT_CAPTURE_BUDGET_MS }
      );
    },
    onTerminal: (decision) => {
      if (decision.status === "ok") {
        log("capture_success");
        // Lifecycle state only — no page text, no HTML, no account info.
        log("availability_result=" + decision.facts.availability);
        chrome.runtime.sendMessage({ type: "CAPTURE_RESULT", captureId: session.captureId, status: "ok", facts: decision.facts });

        return;
      }

      if (decision.status === "CAPTURE_INCOMPLETE") {
        log("capture_incomplete");
      } else if (decision.status === "CAPTURE_TIMEOUT") {
        log("capture_timeout");
      } else {
        log("capture_" + decision.status.toLowerCase());
      }

      chrome.runtime.sendMessage({ type: "CAPTURE_RESULT", captureId: session.captureId, status: decision.status });
    },
  });
}

main();
