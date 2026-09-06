/* global chrome */

/**
 * Shopee-tab content script — thin browser glue around the pure decision
 * logic in ../src/capture-session.js (unit tested there; this file is the
 * untestable timer/messaging wiring around it).
 *
 * Does ABSOLUTELY NOTHING — no polling, no DOM reads beyond the one
 * existence check below, no messages to the background worker beyond the
 * initial query — unless CAPTURE_QUERY confirms an active, user-initiated
 * capture session for this exact tab (task section 4/16: never acts on
 * arbitrary Shopee browsing). Loaded as an ES module (see manifest.json's
 * `"type": "module"` on this content script) purely so it can import the
 * shared, unit-tested decision modules directly rather than duplicating
 * their logic inline.
 */

import { DEFAULT_CAPTURE_BUDGET_MS, runCaptureTick } from "../src/capture-session.js";

const POLL_INTERVAL_MS = 400;
const QUERY_RETRY_ATTEMPTS = 6;
const QUERY_RETRY_DELAY_MS = 250;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function queryActiveSession() {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage({ type: "CAPTURE_QUERY" }, (response) => {
      resolve(chrome.runtime.lastError ? null : response);
    });
  });
}

/** Retries the query briefly — closes the small window between chrome.tabs.create() resolving in the background worker and this tab's own content script starting up. */
async function findActiveSessionWithRetry() {
  for (let attempt = 0; attempt < QUERY_RETRY_ATTEMPTS; attempt += 1) {
    const response = await queryActiveSession();

    if (response && response.active) {
      return { captureId: response.captureId, shopId: response.shopId, itemId: response.itemId };
    }

    await sleep(QUERY_RETRY_DELAY_MS);
  }

  return null;
}

function reportResult(captureId, status, facts) {
  chrome.runtime.sendMessage({ type: "CAPTURE_RESULT", captureId, status, facts });
}

async function runCaptureLoop(session) {
  const startedAt = Date.now();
  let reported = false;

  const tick = () => {
    if (reported) {
      return;
    }

    const decision = runCaptureTick(session, {
      locationHref: window.location.href,
      doc: document,
      elapsedMs: Date.now() - startedAt,
      budgetMs: DEFAULT_CAPTURE_BUDGET_MS,
    });

    if (!decision || decision.status === "pending") {
      return;
    }

    reported = true;
    clearInterval(intervalId);

    if (decision.status === "ok") {
      reportResult(session.captureId, "ok", decision.facts);
    } else {
      reportResult(session.captureId, decision.status);
    }
  };

  const intervalId = setInterval(tick, POLL_INTERVAL_MS);

  // One immediate check too — no reason to wait a full interval before the
  // first look when the page happened to already be ready.
  tick();
}

(async () => {
  const session = await findActiveSessionWithRetry();

  if (!session) {
    return;
  }

  await runCaptureLoop(session);
})();
