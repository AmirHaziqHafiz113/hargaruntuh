/* global chrome */

/**
 * Background service worker — the one place that opens the Shopee tab and
 * relays messages between the two content scripts. Never talks to the
 * Cheapskit server, never writes anything to disk-backed storage: capture
 * sessions live only in `chrome.storage.session` (in-memory, cleared when
 * the browser closes — see chrome.storage.session's own MV3 semantics),
 * and are deleted the moment a result is delivered.
 *
 * Holds the affiliate URL only for the single moment it takes to call
 * chrome.tabs.create() with it — never stored, never logged, never
 * included in any console output anywhere in this file.
 *
 * Declared as an ES module in manifest.json (`"background": {"service_worker":
 * "background.js", "type": "module"}`) — a real, documented MV3 capability
 * for the background service worker specifically (unlike `content_scripts`
 * entries, which have NO such key — see content/shopee-capture.js's own
 * doc for why THAT file stays a classic script). Being a module is what
 * lets this file both `import` the pure session-store logic AND `export`
 * its own handlers for direct unit testing.
 */

import {
  attachShopeeTabId,
  buildSession,
  findSessionByShopeeTabId,
  pruneStaleSessions,
  removeSession,
} from "./src/session-store.js";

const STORAGE_KEY = "cheapskitShopeeCaptures";
/** A SEPARATE storage key for cart-discount captures — a distinct, longer-lived (task section 5) session kind that never shares state with product captures, even though both reuse the exact same pure session-store.js transforms. */
const CART_STORAGE_KEY = "cheapskitShopeeCartCaptures";
const SHOPEE_CART_URL = "https://shopee.com.my/cart";
const LOG_PREFIX = "[cheapskit-shopee-capture]";

async function readSessions(key = STORAGE_KEY) {
  const stored = await chrome.storage.session.get(key);

  return stored[key] ?? {};
}

async function writeSessions(sessions, key = STORAGE_KEY) {
  await chrome.storage.session.set({ [key]: sessions });
}

export async function handleCaptureStart(message, sender, sendResponse) {
  const { captureId, shopId, itemId, affiliateUrl } = message;

  console.log(LOG_PREFIX, "capture_request_received");

  if (typeof captureId !== "string" || typeof shopId !== "string" || typeof itemId !== "string" || typeof affiliateUrl !== "string") {
    sendResponse({ ok: false, reason: "Malformed capture-start message." });

    return;
  }

  const adminTabId = sender.tab && sender.tab.id;

  if (typeof adminTabId !== "number") {
    sendResponse({ ok: false, reason: "No originating admin tab." });

    return;
  }

  // Section 5 fix: the session MUST exist in storage BEFORE the Shopee tab
  // is created — otherwise the new tab's content script can query for an
  // active session (immediately on injection) before this write has
  // completed, and find nothing. `shopeeTabId` starts null here precisely
  // because we don't have it yet; it is attached in a SECOND write right
  // after chrome.tabs.create() resolves, below.
  let sessions = pruneStaleSessions(await readSessions());

  sessions[captureId] = buildSession({ shopId, itemId, adminTabId });
  await writeSessions(sessions);
  console.log(LOG_PREFIX, "session_saved");

  const tab = await chrome.tabs.create({ url: affiliateUrl });
  console.log(LOG_PREFIX, "shopee_tab_created", "tabId=" + tab.id);

  sessions = attachShopeeTabId(await readSessions(), captureId, tab.id);
  await writeSessions(sessions);

  sendResponse({ ok: true });
}

export async function handleCaptureQuery(_message, sender, sendResponse) {
  const tabId = sender.tab && sender.tab.id;

  if (typeof tabId !== "number") {
    sendResponse({ active: false });

    return;
  }

  const sessions = await readSessions();
  const found = findSessionByShopeeTabId(sessions, tabId);

  if (!found) {
    sendResponse({ active: false });

    return;
  }

  sendResponse({
    active: true,
    captureId: found.captureId,
    shopId: found.session.shopId,
    itemId: found.session.itemId,
    createdAt: found.session.createdAt,
  });
}

export async function handleCaptureResult(message, _sender, sendResponse) {
  const { captureId, status, facts } = message;

  console.log(LOG_PREFIX, "capture_result_received", "status=" + status);

  const sessions = await readSessions();
  const session = sessions[captureId];

  if (!session) {
    // Already delivered (or expired) — a duplicate report from a second
    // content-script instance (e.g. a stray tick racing the terminal one)
    // is a safe no-op, never a second delivery to the admin tab.
    sendResponse({ ok: false, reason: "No matching capture session (already completed or expired)." });

    return;
  }

  await writeSessions(removeSession(sessions, captureId));

  try {
    await chrome.tabs.sendMessage(session.adminTabId, { type: "CAPTURE_RESULT", captureId, status, facts });
    sendResponse({ ok: true });
  } catch {
    // The admin tab may have been closed/navigated away — nothing further
    // to do; never throws back into the Shopee tab's content script.
    sendResponse({ ok: false, reason: "Could not reach the original Cheapskit admin tab." });
  }
}

/**
 * Cart-discount capture (task: "Add a second, user-initiated Shopee
 * evidence source: CART DISCOUNT CAPTURE"). Unlike product capture, this
 * NEVER navigates to admin-controlled content — it only opens Shopee's own
 * generic, unmodified cart page (SHOPEE_CART_URL) as a convenience, exactly
 * like clicking Shopee's own cart icon would. Adding items, selecting
 * them, applying a voucher, and opening Discount Detail all remain entirely
 * manual admin actions (task section 4) — this function does none of them.
 *
 * `shopId`/`itemId` are OPTIONAL here: the admin's client already knows
 * them from the earlier product-evidence step, but a cart page's own URL
 * carries no item identity the way a product page's does, so they exist
 * purely as later best-effort cross-check context — see
 * cart-capture-session.js's own doc.
 */
export async function handleCartCaptureStart(message, sender, sendResponse) {
  const { captureId, shopId, itemId } = message;

  console.log(LOG_PREFIX, "cart_capture_request_received");

  if (typeof captureId !== "string" || captureId.length === 0) {
    sendResponse({ ok: false, reason: "Malformed cart-capture-start message." });

    return;
  }

  const adminTabId = sender.tab && sender.tab.id;

  if (typeof adminTabId !== "number") {
    sendResponse({ ok: false, reason: "No originating admin tab." });

    return;
  }

  // Same section-5 ordering fix as product capture: session saved BEFORE
  // the tab exists.
  let sessions = pruneStaleSessions(await readSessions(CART_STORAGE_KEY));

  sessions[captureId] = buildSession({
    shopId: typeof shopId === "string" ? shopId : null,
    itemId: typeof itemId === "string" ? itemId : null,
    adminTabId,
  });
  await writeSessions(sessions, CART_STORAGE_KEY);
  console.log(LOG_PREFIX, "cart_session_saved");

  const tab = await chrome.tabs.create({ url: SHOPEE_CART_URL });
  console.log(LOG_PREFIX, "cart_tab_created", "tabId=" + tab.id);

  sessions = attachShopeeTabId(await readSessions(CART_STORAGE_KEY), captureId, tab.id);
  await writeSessions(sessions, CART_STORAGE_KEY);

  sendResponse({ ok: true });
}

export async function handleCartCaptureQuery(_message, sender, sendResponse) {
  const tabId = sender.tab && sender.tab.id;

  if (typeof tabId !== "number") {
    sendResponse({ active: false });

    return;
  }

  const sessions = await readSessions(CART_STORAGE_KEY);
  const found = findSessionByShopeeTabId(sessions, tabId);

  if (!found) {
    sendResponse({ active: false });

    return;
  }

  sendResponse({
    active: true,
    captureId: found.captureId,
    shopId: found.session.shopId,
    itemId: found.session.itemId,
    createdAt: found.session.createdAt,
  });
}

export async function handleCartCaptureResult(message, _sender, sendResponse) {
  const { captureId, status, facts } = message;

  console.log(LOG_PREFIX, "cart_capture_result_received", "status=" + status);

  const sessions = await readSessions(CART_STORAGE_KEY);
  const session = sessions[captureId];

  if (!session) {
    sendResponse({ ok: false, reason: "No matching cart-capture session (already completed or expired)." });

    return;
  }

  await writeSessions(removeSession(sessions, captureId), CART_STORAGE_KEY);

  try {
    await chrome.tabs.sendMessage(session.adminTabId, { type: "CART_CAPTURE_RESULT", captureId, status, facts });
    sendResponse({ ok: true });
  } catch {
    sendResponse({ ok: false, reason: "Could not reach the original Cheapskit admin tab." });
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || typeof message.type !== "string") {
    return false;
  }

  switch (message.type) {
    case "CAPTURE_START":
      handleCaptureStart(message, sender, sendResponse);

      return true;
    case "CAPTURE_QUERY":
      handleCaptureQuery(message, sender, sendResponse);

      return true;
    case "CAPTURE_RESULT":
      handleCaptureResult(message, sender, sendResponse);

      return true;
    case "CART_CAPTURE_START":
      handleCartCaptureStart(message, sender, sendResponse);

      return true;
    case "CART_CAPTURE_QUERY":
      handleCartCaptureQuery(message, sender, sendResponse);

      return true;
    case "CART_CAPTURE_RESULT":
      handleCartCaptureResult(message, sender, sendResponse);

      return true;
    default:
      return false;
  }
});

/**
 * Diagnostic only (task section 4's `shopee_tab_updated status=...`
 * breadcrumb) — never used for capture logic itself (the content script's
 * own polling, timed from session.createdAt, is what actually decides
 * readiness). Lets a developer see in the service worker console whether
 * the Shopee tab is navigating/redirecting at all, independent of whether
 * the content script ever reports back.
 */
chrome.tabs.onUpdated.addListener(async (tabId, changeInfo) => {
  if (!changeInfo.status) {
    return;
  }

  const sessions = await readSessions();

  if (findSessionByShopeeTabId(sessions, tabId)) {
    console.log(LOG_PREFIX, "shopee_tab_updated", "status=" + changeInfo.status);

    return;
  }

  const cartSessions = await readSessions(CART_STORAGE_KEY);

  if (findSessionByShopeeTabId(cartSessions, tabId)) {
    console.log(LOG_PREFIX, "cart_tab_updated", "status=" + changeInfo.status);
  }
});
