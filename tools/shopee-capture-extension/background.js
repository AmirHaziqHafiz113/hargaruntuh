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

/** First 8 chars only — enough to correlate log lines for one capture without logging anything sensitive (never the affiliate URL). */
function shortId(id) {
  return typeof id === "string" && id.length > 0 ? id.slice(0, 8) : "unknown";
}

/** Bounded, safe production diagnostics (task Part 10). */
function logStage(captureId, stage, extra = "") {
  console.log(LOG_PREFIX, `session=${shortId(captureId)} stage=${stage}${extra ? " " + extra : ""}`);
}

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

  // `active: false` — queue/bulk processing (and any capture in general)
  // must never steal focus from the admin's own tab; the admin stays on
  // Cheapskit the whole time. See handleCaptureResult/handleCaptureAbort
  // below for the matching tab CLOSE, which never existed before this.
  const tab = await chrome.tabs.create({ url: affiliateUrl, active: false });
  console.log(LOG_PREFIX, "shopee_tab_created", "tabId=" + tab.id);
  logStage(captureId, "TAB_CREATED", "tabId=" + tab.id);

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

/**
 * Best-effort tab close — swallows any error (the tab may already be gone,
 * e.g. the admin closed it manually) so a close failure never blocks
 * delivering the capture result or responding to the caller. Never called
 * with a null/undefined id (both call sites below check first).
 *
 * ONLY ever called from handleCaptureResult (a genuinely terminal
 * CAPTURE_RESULT — see that function's own doc for why every result
 * reaching it is now safe to close on) and handleCaptureAbort (the
 * authoritative deadline has elapsed — task Part 8's "FINAL TIMEOUT/ABORT"
 * allowed-close condition). Never called for a merely PENDING/in-progress
 * capture — decideCaptureTick (capture-session.js) is what stopped
 * reporting DOM_NOT_READY/CAPTURE_INCOMPLETE as premature terminal results
 * in the first place, so there is no third call site that could close a
 * tab too early.
 */
async function closeShopeeTab(captureId, shopeeTabId) {
  if (typeof shopeeTabId !== "number") {
    return;
  }

  try {
    await chrome.tabs.remove(shopeeTabId);
    logStage(captureId, "TAB_CLOSED", "tabId=" + shopeeTabId);
  } catch {
    // Already closed, or never fully opened — nothing further to do.
  }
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

  // Every CAPTURE_RESULT that reaches this handler is, by construction,
  // genuinely terminal: decideCaptureTick (capture-session.js) only ever
  // sends one once a real success, a deterministic rejection (identity
  // mismatch / unsupported page), a confirmed login/security wall, or the
  // authoritative CAPTURE_OPERATION_TIMEOUT_MS deadline is reached — never
  // for a merely-not-ready-yet or ambiguous-but-still-retryable read (task
  // Part 8). So closing the tab here unconditionally is correct, not
  // premature. Sequential queue processing must never accumulate open tabs.
  await closeShopeeTab(captureId, session.shopeeTabId);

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
 * The admin tab's own RESULT_TIMEOUT_MS backstop (useShopeeCapture.ts) has
 * fired — the content script never reported a terminal result in time.
 * Cleans up the orphaned session/tab so a timed-out item never leaves a
 * Shopee tab open (task Part A section 5/9). A safe no-op if the session
 * already completed normally in the meantime (the race is harmless either
 * way — whichever side acts first wins, and this handler never throws back
 * to the caller for an already-gone session).
 */
export async function handleCaptureAbort(message, _sender, sendResponse) {
  const { captureId } = message;

  console.log(LOG_PREFIX, "capture_abort_received");

  const sessions = await readSessions();
  const session = sessions[captureId];

  if (!session) {
    sendResponse({ ok: true });

    return;
  }

  await writeSessions(removeSession(sessions, captureId));
  await closeShopeeTab(captureId, session.shopeeTabId);

  sendResponse({ ok: true });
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
    case "CAPTURE_ABORT":
      handleCaptureAbort(message, sender, sendResponse);

      return true;
    default:
      return false;
  }
});

/**
 * Diagnostic only (task Part 10's NAVIGATION_STARTED/NAVIGATION_COMPLETE
 * stages) — never used for capture logic itself (the content script's own
 * polling, timed from session.createdAt, is what actually decides
 * readiness; a background tab reaching Chrome's "complete" status does not
 * by itself mean Shopee's own client-side hydration has finished). Lets a
 * developer see in the service worker console whether — and how many times
 * — the Shopee tab is navigating/redirecting, independent of whether the
 * content script ever reports back.
 */
chrome.tabs.onUpdated.addListener(async (tabId, changeInfo) => {
  if (!changeInfo.status) {
    return;
  }

  const sessions = await readSessions();
  const found = findSessionByShopeeTabId(sessions, tabId);

  if (!found) {
    return;
  }

  console.log(LOG_PREFIX, "shopee_tab_updated", "status=" + changeInfo.status);
  logStage(found.captureId, changeInfo.status === "complete" ? "NAVIGATION_COMPLETE" : "NAVIGATION_STARTED", "tabId=" + tabId);
});

/**
 * -----------------------------------------------------------------------------
 * Active Shopee deal revalidation — alarm + BEST-EFFORT relay (task Part B)
 * -----------------------------------------------------------------------------
 * This service worker has no network access to Cheapskit at all (see this
 * file's own top-of-file doc) and no way to hold Cheapskit's admin auth
 * independently of an already-logged-in browser tab — so a recheck can only
 * ever run INSIDE the admin's own /admin/sources/shopee tab, via the exact
 * same message-relay trust model the capture bridge above already uses.
 * What this alarm actually does is narrow and honest: wake up on schedule,
 * and if (and only if) a matching Cheapskit tab happens to be open right
 * now, ask it to run its own due-check. If no such tab is open, this is a
 * documented no-op — never a new credential, never a new endpoint, never a
 * way to act with no Cheapskit tab open anywhere.
 */
export const RECHECK_ALARM_NAME = "shopee-recheck";
const RECHECK_ALARM_PERIOD_MINUTES = 60;
const ADMIN_TAB_URL_PATTERNS = [
  "https://cheapskit.com/admin/sources/shopee*",
  "http://localhost:3000/admin/sources/shopee*",
];
const STARTUP_CATCH_UP_KEY = "cheapskitShopeeStartupCatchUp";

/** Idempotent — chrome.alarms.create with an existing name simply resets that alarm's schedule, never creates a second one. */
export function registerRecheckAlarm() {
  chrome.alarms.create(RECHECK_ALARM_NAME, { periodInMinutes: RECHECK_ALARM_PERIOD_MINUTES });
}

/**
 * Relays the alarm to an open, matching admin tab if one exists — the ONLY
 * two outcomes are "a tab was found and messaged" or "nothing to do right
 * now" (task section 22: honest no-op, never pretends to act with no tab
 * open). `startupCatchUp` marks this as the one-time post-launch check
 * (task section Z) rather than a routine hourly wake.
 */
export async function handleRecheckAlarm(startupCatchUp = false) {
  const tabs = await chrome.tabs.query({ url: ADMIN_TAB_URL_PATTERNS });

  if (tabs.length === 0) {
    console.log(LOG_PREFIX, "recheck_alarm_no_admin_tab_open");

    return { relayed: false };
  }

  for (const tab of tabs) {
    try {
      await chrome.tabs.sendMessage(tab.id, { type: "RECHECK_ALARM", startupCatchUp });
    } catch {
      // That specific tab may be mid-navigation/unreachable — try the rest.
    }
  }

  return { relayed: true, tabCount: tabs.length };
}

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === RECHECK_ALARM_NAME) {
    handleRecheckAlarm(false);
  }
});

chrome.runtime.onInstalled.addListener(() => {
  registerRecheckAlarm();
});

/**
 * Chrome cannot be woken from fully off (task section 19) — this only ever
 * fires when Chrome itself starts up while already running is a no-op
 * concept for onStartup. Sets a flag content/admin-bridge.js reads on
 * injection so that whenever /admin/sources/shopee is next opened, it
 * prioritizes overdue deals immediately (listDueActiveShopeeDeals already
 * orders most-overdue-first) rather than waiting for the next hourly alarm
 * (task section Z) — still bounded by "only when that tab actually opens,"
 * same honest limitation as the alarm relay above.
 */
chrome.runtime.onStartup.addListener(async () => {
  registerRecheckAlarm();
  await chrome.storage.local.set({ [STARTUP_CATCH_UP_KEY]: true });
});
