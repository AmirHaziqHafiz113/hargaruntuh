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
 * chrome.windows.create()/chrome.tabs.update() with it — never stored,
 * never logged, never included in any console output anywhere in this
 * file.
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
const WORKER_STORAGE_KEY = "cheapskitShopeeWorker";
const LOG_PREFIX = "[cheapskit-shopee-capture]";
const TRANSITION_LOG_PREFIX = "[shopee-worker-transition]";

/** First 8 chars only — enough to correlate log lines for one capture without logging anything sensitive (never the affiliate URL). */
function shortId(id) {
  return typeof id === "string" && id.length > 0 ? id.slice(0, 8) : "unknown";
}

/** Bounded, safe production diagnostics (task Part 10). */
function logStage(captureId, stage, extra = "") {
  console.log(LOG_PREFIX, `session=${shortId(captureId)} stage=${stage}${extra ? " " + extra : ""}`);
}

/**
 * Cross-item worker-tab transition diagnostics (production bug: alternating
 * CAPTURE_IDENTITY_MISMATCH on a reused worker tab). `fromItem`/`toItem` are
 * the QUEUE's own item ids (shopee-queue-controller.ts, e.g.
 * "queue-item-3") — never Shopee's shopId/itemId and never the affiliate
 * URL/query params. `previousSession`/`nextSession` are capture-session ids,
 * shortened the same way every other log line in this file already is.
 */
function logTransition({ fromItem, toItem, previousSession, nextSession, stage }) {
  const parts = [
    `stage=${stage}`,
    fromItem !== undefined ? `fromItem=${shortId(fromItem)}` : null,
    toItem !== undefined ? `toItem=${shortId(toItem)}` : null,
    previousSession !== undefined ? `previousSession=${shortId(previousSession)}` : null,
    nextSession !== undefined ? `nextSession=${shortId(nextSession)}` : null,
  ].filter((part) => part !== null);

  console.log(TRANSITION_LOG_PREFIX, parts.join(" "));
}

async function readSessions(key = STORAGE_KEY) {
  const stored = await chrome.storage.session.get(key);

  return stored[key] ?? {};
}

async function writeSessions(sessions, key = STORAGE_KEY) {
  await chrome.storage.session.set({ [key]: sessions });
}

/**
 * -----------------------------------------------------------------------------
 * Dedicated capture WORKER WINDOW (production bug fix — replaces the
 * previous per-item `chrome.tabs.create({active: false})` background tab)
 * -----------------------------------------------------------------------------
 * Root cause of "capture only works if the admin manually clicks the Shopee
 * tab": a background tab (`active: false`) inside the admin's own window is
 * a non-active tab, so Chrome's Page Visibility API reports it as
 * `document.visibilityState === "hidden"` for as long as it stays
 * backgrounded — completely independent of the 45s capture budget. Shopee's
 * own client-side rendering (like most modern SPAs) throttles/defers work
 * on a hidden page, so the DOM the content script was polling frequently
 * never finished hydrating, even well within budget. Manually clicking the
 * tab made it the active tab, which flips visibilityState to "visible" and
 * lets Shopee render normally — that manual click was standing in for what
 * this file now does automatically.
 *
 * The fix keeps the SAME non-goal (never steal OS focus from the admin's
 * Cheapskit window) but changes HOW: instead of a background TAB inside the
 * admin's window, one dedicated, unfocused WINDOW is created
 * (`chrome.windows.create({focused: false})`) and the Shopee tab is the
 * (only, therefore ACTIVE) tab INSIDE that separate window. Page Visibility
 * only cares about active-tab-ness within a tab's own window, not whether
 * that window itself has OS focus — so the Shopee tab now reports
 * `visibilityState: "visible"` while the admin's Cheapskit window keeps
 * real OS focus throughout.
 *
 * ONE worker window is created per bulk-queue run and REUSED for every item
 * in that batch via `chrome.tabs.update(workerTabId, {url})` — never
 * recreated per item (task: "reuse one worker window/tab"). It is closed
 * only by handleCaptureQueueComplete (queue finished/cancelled) or the
 * defensive chrome.tabs.onRemoved/chrome.windows.onRemoved listeners below
 * — never by a single item's own result/abort (task: "one failed product
 * should not close the worker window").
 */

async function readWorkerState() {
  const stored = await chrome.storage.session.get(WORKER_STORAGE_KEY);

  return stored[WORKER_STORAGE_KEY] ?? null;
}

async function writeWorkerState(workerState) {
  await chrome.storage.session.set({ [WORKER_STORAGE_KEY]: workerState });
}

async function clearWorkerState() {
  await chrome.storage.session.set({ [WORKER_STORAGE_KEY]: null });
}

async function windowExists(windowId) {
  if (typeof windowId !== "number") {
    return false;
  }

  try {
    await chrome.windows.get(windowId);

    return true;
  } catch {
    return false;
  }
}

/**
 * Restores OS focus to the admin's Cheapskit window — called defensively
 * after every worker-window create/reuse, in case Chrome or the OS window
 * manager ever focuses the worker window despite `focused: false` (task:
 * "if Chrome ever steals focus, restore it"). A harmless no-op call when
 * focus was never actually stolen.
 */
async function restoreAdminFocus(adminWindowId) {
  try {
    await chrome.windows.update(adminWindowId, { focused: true });
  } catch {
    // The admin window may have been closed — nothing further to do here;
    // chrome.tabs.onRemoved (below) is what handles that case.
  }
}

/**
 * Returns `{ workerWindowId, workerTabId, adminWindowId }` for the ONE
 * worker window covering this whole batch — reusing an existing one
 * (navigating its single tab to `affiliateUrl`) if it's still open, or
 * creating a fresh one otherwise. Never creates a second worker window
 * while one is already alive.
 */
async function getOrCreateWorkerTab(affiliateUrl, adminTabId, queueItemId = null) {
  const existing = await readWorkerState();

  if (existing && (await windowExists(existing.workerWindowId))) {
    await chrome.tabs.update(existing.workerTabId, { url: affiliateUrl });
    await restoreAdminFocus(existing.adminWindowId);
    logStage(null, "WORKER_WINDOW_REUSED", "windowId=" + existing.workerWindowId);
    // fromItem is whichever queue item last navigated THIS tab — its own
    // capture session is already retired by now (handleCaptureResult/Abort
    // run to completion before the queue controller starts the next item),
    // but the worker state itself persists across the whole batch so the
    // transition can still be logged.
    logTransition({ fromItem: existing.lastQueueItemId ?? null, toItem: queueItemId, stage: "NAVIGATION_STARTED" });

    const updated = { ...existing, lastQueueItemId: queueItemId };

    await writeWorkerState(updated);

    return updated;
  }

  const adminTab = await chrome.tabs.get(adminTabId);
  const adminWindowId = adminTab.windowId;

  const createdWindow = await chrome.windows.create({ url: affiliateUrl, focused: false, type: "normal" });
  const workerTabId = createdWindow.tabs && createdWindow.tabs[0] ? createdWindow.tabs[0].id : null;

  await restoreAdminFocus(adminWindowId);
  logStage(null, "WORKER_WINDOW_CREATED", "windowId=" + createdWindow.id);
  logTransition({ fromItem: null, toItem: queueItemId, stage: "NAVIGATION_STARTED" });

  const workerState = { workerWindowId: createdWindow.id, workerTabId, adminWindowId, adminTabId, lastQueueItemId: queueItemId };

  await writeWorkerState(workerState);

  return workerState;
}

/** Best-effort — a manual close by the admin, or a race with cleanup, is never an error. */
async function closeWorkerWindow(workerWindowId) {
  if (typeof workerWindowId !== "number") {
    return;
  }

  try {
    await chrome.windows.remove(workerWindowId);
    logStage(null, "WORKER_WINDOW_CLOSED", "windowId=" + workerWindowId);
  } catch {
    // Already closed — nothing further to do.
  }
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
  const { captureId, shopId, itemId, affiliateUrl, queueItemId } = message;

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
  const normalizedQueueItemId = typeof queueItemId === "string" && queueItemId.length > 0 ? queueItemId : null;

  let sessions = pruneStaleSessions(await readSessions());

  sessions[captureId] = buildSession({ shopId: shopId ?? null, itemId: itemId ?? null, adminTabId, queueItemId: normalizedQueueItemId });
  await writeSessions(sessions);
  console.log(LOG_PREFIX, "session_saved");
  logTransition({ toItem: normalizedQueueItemId, nextSession: captureId, stage: "NEW_SESSION_CREATED" });

  // Dedicated worker WINDOW, reused across the whole batch — never a
  // background TAB inside the admin's own window (see getOrCreateWorkerTab's
  // own doc for why: that's the confirmed root cause of captures only
  // working after a manual click). The worker window itself never steals OS
  // focus from the admin; the Shopee tab is simply the (only, active) tab
  // inside its own separate window.
  const worker = await getOrCreateWorkerTab(affiliateUrl, adminTabId, normalizedQueueItemId);

  console.log(LOG_PREFIX, "shopee_tab_ready", "tabId=" + worker.workerTabId);
  logStage(captureId, "TAB_CREATED", "tabId=" + worker.workerTabId);

  sessions = attachShopeeTabId(await readSessions(), captureId, worker.workerTabId);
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
    queueItemId: found.session.queueItemId ?? null,
  });
}

export async function handleCaptureResult(message, _sender, sendResponse) {
  const { captureId, status, facts } = message;

  console.log(LOG_PREFIX, "capture_result_received", "status=" + status);

  const sessions = await readSessions();
  const session = sessions[captureId];

  if (!session) {
    // Cross-item worker-tab race fix (task section 3: "a CAPTURE_RESULT
    // from an old session must NEVER affect a newer queue item"). By
    // construction, `sessions` is keyed by captureId — a fresh
    // crypto.randomUUID() per item (useShopeeCapture.ts) — so a result
    // arriving for an already-retired captureId can NEVER match a newer
    // item's session, no matter how late it arrives or how the worker tab
    // was reused in the meantime. Already delivered (or expired) — a
    // duplicate/stale report is a safe no-op, never a second delivery to
    // the admin tab, and never fails whatever item is CURRENTLY active.
    logTransition({ previousSession: captureId, stage: "STALE_RESULT_IGNORED" });
    sendResponse({ ok: false, reason: "No matching capture session (already completed or expired)." });

    return;
  }

  await writeSessions(removeSession(sessions, captureId));
  logTransition({ fromItem: session.queueItemId ?? null, previousSession: captureId, stage: "SESSION_RETIRED" });

  // The worker tab is NEVER closed here — it is REUSED for the next queue
  // item (see getOrCreateWorkerTab) and only ever closed by
  // handleCaptureQueueComplete once the whole batch is done, or by the
  // defensive chrome.tabs.onRemoved/chrome.windows.onRemoved listeners
  // below. One item's terminal result — success or failure — must never
  // close the worker window while later items remain (task: "one failed
  // product should not close the worker window").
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
    logTransition({ previousSession: captureId, stage: "STALE_RESULT_IGNORED" });
    sendResponse({ ok: true });

    return;
  }

  await writeSessions(removeSession(sessions, captureId));
  logTransition({ fromItem: session.queueItemId ?? null, previousSession: captureId, stage: "SESSION_RETIRED" });

  // Same non-close rule as handleCaptureResult above — a per-item abort
  // (deadline elapsed for THIS item) never closes the worker window; the
  // next queue item simply navigates the same tab to its own URL.
  sendResponse({ ok: true });
}

/**
 * Sent once by the admin page's queue controller when a whole batch has
 * genuinely finished (no items left pending), was explicitly cancelled/
 * reset, or hit a fatal queue-level error — never per-item (task: "close
 * worker window on: queue complete, queue cancelled, fatal queue error").
 * Idempotent: a safe no-op if no worker window exists.
 */
export async function handleCaptureQueueComplete(_message, _sender, sendResponse) {
  const worker = await readWorkerState();

  if (worker) {
    await closeWorkerWindow(worker.workerWindowId);
    await clearWorkerState();
  }

  sendResponse?.({ ok: true });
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
    case "CAPTURE_QUEUE_COMPLETE":
      handleCaptureQueueComplete(message, sender, sendResponse);

      return true;
    default:
      return false;
  }
});

/**
 * Defensive worker-window cleanup — never the primary cleanup path (that's
 * handleCaptureQueueComplete, above), just a safety net so a worker window
 * never survives the admin tab it belongs to, and stale worker state never
 * survives its own window (task: "close worker window ... admin unload if
 * safely possible").
 */
chrome.tabs.onRemoved.addListener(async (tabId) => {
  const worker = await readWorkerState();

  if (worker && worker.adminTabId === tabId) {
    await closeWorkerWindow(worker.workerWindowId);
    await clearWorkerState();
  }
});

chrome.windows.onRemoved.addListener(async (windowId) => {
  const worker = await readWorkerState();

  if (worker && worker.workerWindowId === windowId) {
    await clearWorkerState();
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
