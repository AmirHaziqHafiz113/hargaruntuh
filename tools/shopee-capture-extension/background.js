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
const LOG_PREFIX = "[cheapskit-shopee-capture]";

async function readSessions(key = STORAGE_KEY) {
  const stored = await chrome.storage.session.get(key);

  return stored[key] ?? {};
}

async function writeSessions(sessions, key = STORAGE_KEY) {
  await chrome.storage.session.set({ [key]: sessions });
}

/**
 * `shopId`/`itemId` may be EITHER a pair of non-empty strings
 * (VERIFIED_IDENTITY_CAPTURE — the server already resolved identity) OR
 * both `null`/absent (DISCOVER_IDENTITY_CAPTURE — the server's own
 * redirect-following could not; see analyze.ts's BROWSER_RESOLUTION_REQUIRED
 * and capture-session.js's own "Two capture modes" doc). Never a mix of one
 * known and one missing.
 */
function isValidCaptureIdentity(shopId, itemId) {
  const hasKnownIdentity = typeof shopId === "string" && shopId.length > 0 && typeof itemId === "string" && itemId.length > 0;
  const hasNoIdentity = (shopId === null || shopId === undefined) && (itemId === null || itemId === undefined);

  return hasKnownIdentity || hasNoIdentity;
}

export async function handleCaptureStart(message, sender, sendResponse) {
  const { captureId, shopId, itemId, affiliateUrl } = message;

  console.log(LOG_PREFIX, "capture_request_received");

  if (typeof captureId !== "string" || typeof affiliateUrl !== "string" || !isValidCaptureIdentity(shopId, itemId)) {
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

  sessions[captureId] = buildSession({ shopId: shopId ?? null, itemId: itemId ?? null, adminTabId });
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
  }
});
