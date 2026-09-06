/* global chrome */

/**
 * Shopee-cart-tab content script — thin browser glue around the pure,
 * unit-tested logic in ../src/{identity,cart-extract,cart-capture-session,bootstrap}.js.
 *
 * Classic script (not a module) for the SAME reason shopee-capture.js is —
 * see that file's own doc: Manifest V3 `content_scripts` entries have no
 * "type": "module" option. Loads its real ES module dependencies via
 * dynamic `import(chrome.runtime.getURL(...))` instead.
 *
 * Does nothing at all unless CAPTURE_QUERY confirms an active,
 * user-initiated CART capture session for this exact tab (task section 5/6:
 * never acts on arbitrary Shopee cart browsing). Uses the SAME
 * findActiveSessionWithRetry/startCaptureLoop bootstrap helpers product
 * capture uses — they are generic, not product-specific.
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
  const [bootstrap, cartCaptureSession] = await Promise.all([
    import(chrome.runtime.getURL("src/bootstrap.js")),
    import(chrome.runtime.getURL("src/cart-capture-session.js")),
  ]);

  return { ...bootstrap, ...cartCaptureSession };
}

async function main() {
  log("cart_content_script_loaded");

  const { findActiveSessionWithRetry, startCaptureLoop, runCartCaptureTick, DEFAULT_CART_CAPTURE_BUDGET_MS } = await loadModules();

  log("cart_session_lookup_start");

  const session = await findActiveSessionWithRetry({
    sendMessage: (message) => sendMessage({ ...message, type: "CART_CAPTURE_QUERY" }),
  });

  if (!session) {
    log("cart_session_missing");

    return;
  }

  log("cart_session_found");

  let pollAttempt = 0;

  startCaptureLoop({
    session,
    now: Date.now,
    decide: (elapsedMs) => {
      pollAttempt += 1;
      log("cart_poll_tick", "attempt=" + pollAttempt);

      return runCartCaptureTick(session, { doc: document, elapsedMs, budgetMs: DEFAULT_CART_CAPTURE_BUDGET_MS });
    },
    onTerminal: (decision) => {
      if (decision.status === "ok") {
        log("cart_capture_success");
        chrome.runtime.sendMessage({ type: "CART_CAPTURE_RESULT", captureId: session.captureId, status: "ok", facts: decision.facts });

        return;
      }

      log("cart_" + decision.status.toLowerCase());
      chrome.runtime.sendMessage({ type: "CART_CAPTURE_RESULT", captureId: session.captureId, status: decision.status });
    },
  });
}

main();
