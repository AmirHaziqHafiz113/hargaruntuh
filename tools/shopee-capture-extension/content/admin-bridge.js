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

window.addEventListener("message", (event) => {
  if (event.source !== window || event.origin !== window.location.origin) {
    return;
  }

  const data = event.data;

  if (!data || data.source !== PAGE_MESSAGE_SOURCE) {
    return;
  }

  if (data.type === "CHEAPSKIT_SHOPEE_CAPTURE_START") {
    const { captureId, shopId, itemId, affiliateUrl } = data;

    log("capture_request_received");

    // Immediate ack, BEFORE talking to the background worker at all — this is
    // what lets the page reliably detect "the extension is installed and
    // enabled" within a short timeout (task section 13), independent of how
    // long opening the Shopee tab itself takes.
    postToPage({ type: "CHEAPSKIT_SHOPEE_CAPTURE_ACK", captureId });

    chrome.runtime.sendMessage({ type: "CAPTURE_START", captureId, shopId, itemId, affiliateUrl }, (response) => {
      if (chrome.runtime.lastError || !response || !response.ok) {
        postToPage({ type: "CHEAPSKIT_SHOPEE_CAPTURE_RESULT", captureId, status: "CAPTURE_EXTENSION_NOT_FOUND" });
      }
    });

    return;
  }

  if (data.type === "CHEAPSKIT_SHOPEE_CART_CAPTURE_START") {
    const { captureId, shopId, itemId } = data;

    log("cart_capture_request_received");

    postToPage({ type: "CHEAPSKIT_SHOPEE_CART_CAPTURE_ACK", captureId });

    chrome.runtime.sendMessage({ type: "CART_CAPTURE_START", captureId, shopId, itemId }, (response) => {
      if (chrome.runtime.lastError || !response || !response.ok) {
        postToPage({ type: "CHEAPSKIT_SHOPEE_CART_CAPTURE_RESULT", captureId, status: "CART_EXTENSION_NOT_FOUND" });
      }
    });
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
    });

    return;
  }

  if (message.type === "CART_CAPTURE_RESULT") {
    log("cart_result_forwarded_to_admin");

    postToPage({
      type: "CHEAPSKIT_SHOPEE_CART_CAPTURE_RESULT",
      captureId: message.captureId,
      status: message.status,
      facts: message.facts,
    });
  }
});
