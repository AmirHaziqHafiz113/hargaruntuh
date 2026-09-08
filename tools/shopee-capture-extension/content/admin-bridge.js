/* global chrome */
"use strict";

/**
 * Admin-tab bridge — the ONLY code that talks to the Cheapskit React page
 * directly (via `window.postMessage`), and the ONLY code that talks to the
 * extension's background service worker on the admin-tab side. Injected
 * only on https://cheapskit.com/admin/sources/shopee* (and the localhost
 * dev equivalent) per manifest.json's own host-scoped match — never a
 * broader page.
 *
 * Every message from the page is checked for `event.source === window`
 * (same-window, never a nested iframe) and `event.origin ===
 * window.location.origin` before anything happens with it — this keeps an
 * unrelated script on the same origin's OTHER pages, or an embedded frame,
 * from ever triggering a capture.
 *
 * Never logs the affiliate URL — it only ever passes through as a message
 * field on its way to the background service worker.
 */

const PAGE_MESSAGE_SOURCE = "cheapskit-admin";
const EXTENSION_MESSAGE_SOURCE = "cheapskit-extension";
const LOG_PREFIX = "[cheapskit-shopee-capture]";

function log(...args) {
  console.log(LOG_PREFIX, ...args);
}

function postToPage(payload) {
  window.postMessage({ source: EXTENSION_MESSAGE_SOURCE, ...payload }, window.location.origin);
}

log("admin_bridge_ready");

// One-time, best-effort: if background.js's onStartup handler left the
// catch-up flag set (task Part B section Z — "browser startup prioritizes
// overdue items"), tell the page immediately on load rather than waiting
// for the next hourly alarm. Cleared right after reading so a later
// reload of this same tab doesn't repeat the catch-up notice forever.
chrome.storage.local.get("cheapskitShopeeStartupCatchUp").then((stored) => {
  if (stored.cheapskitShopeeStartupCatchUp) {
    chrome.storage.local.remove("cheapskitShopeeStartupCatchUp");
    postToPage({ type: "CHEAPSKIT_SHOPEE_RECHECK_ALARM", startupCatchUp: true });
  }
});

window.addEventListener("message", (event) => {
  if (event.source !== window || event.origin !== window.location.origin) {
    return;
  }

  const data = event.data;

  if (!data || data.source !== PAGE_MESSAGE_SOURCE) {
    return;
  }

  // Extension readiness handshake (production bug fix, task section 2) —
  // answered the instant this script is injected, never touching
  // background.js or opening any tab. Lets the admin page confirm the
  // extension is connected BEFORE creating any queue items, rather than
  // silently queuing links nothing can ever process.
  if (data.type === "CHEAPSKIT_SHOPEE_PING") {
    postToPage({ type: "CHEAPSKIT_SHOPEE_PONG", pingId: data.pingId });

    return;
  }

  if (data.type === "CHEAPSKIT_SHOPEE_CAPTURE_START") {
    const { captureId, shopId, itemId, affiliateUrl, queueItemId } = data;

    log("capture_request_received");

    // Immediate ack, BEFORE talking to the background worker at all — this is
    // what lets the page reliably detect "the extension is installed and
    // enabled" within a short timeout (task section 13), independent of how
    // long opening the Shopee tab itself takes.
    postToPage({ type: "CHEAPSKIT_SHOPEE_CAPTURE_ACK", captureId });

    chrome.runtime.sendMessage({ type: "CAPTURE_START", captureId, shopId, itemId, affiliateUrl, queueItemId }, (response) => {
      if (chrome.runtime.lastError || !response || !response.ok) {
        postToPage({ type: "CHEAPSKIT_SHOPEE_CAPTURE_RESULT", captureId, status: "CAPTURE_EXTENSION_NOT_FOUND" });
      }
    });

    return;
  }

  // The page's own RESULT_TIMEOUT_MS backstop fired (useShopeeCapture.ts) —
  // relay to the background worker so it can close the orphaned Shopee tab
  // (task Part A section 5/9: no leftover tabs on timeout).
  if (data.type === "CHEAPSKIT_SHOPEE_CAPTURE_ABORT") {
    const { captureId } = data;

    log("capture_abort_forwarded");

    chrome.runtime.sendMessage({ type: "CAPTURE_ABORT", captureId });

    return;
  }

  // The page's bulk queue has genuinely finished (or was cancelled/reset) —
  // tells background.js to close the dedicated worker window now, rather
  // than leaving it open indefinitely (task: "close worker window on queue
  // complete/cancelled").
  if (data.type === "CHEAPSKIT_SHOPEE_QUEUE_COMPLETE") {
    log("queue_complete_forwarded");

    chrome.runtime.sendMessage({ type: "CAPTURE_QUEUE_COMPLETE" });
  }
});

chrome.runtime.onMessage.addListener((message) => {
  if (!message) {
    return;
  }

  if (message.type === "CAPTURE_RESULT") {
    log("result_forwarded_to_admin");

    postToPage({
      type: "CHEAPSKIT_SHOPEE_CAPTURE_RESULT",
      captureId: message.captureId,
      status: message.status,
      facts: message.facts,
      // Diagnostics only (file-import identity hardening's [shopee-file-item]
      // log, shopee-queue-controller.ts) — only ever set for a
      // CAPTURE_IDENTITY_MISMATCH result; never consulted by any capture
      // decision on this side either.
      actualShopId: message.actualShopId,
      actualItemId: message.actualItemId,
    });

    return;
  }

  if (message.type === "RECHECK_ALARM") {
    log("recheck_alarm_forwarded_to_admin");

    postToPage({ type: "CHEAPSKIT_SHOPEE_RECHECK_ALARM", startupCatchUp: Boolean(message.startupCatchUp) });
  }
});
