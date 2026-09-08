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
 * chrome.windows.create()/chrome.tabs.create() with it — never stored,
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
const LIFECYCLE_STATE_KEY = "cheapskitShopeeLifecycleState";
const LOG_PREFIX = "[cheapskit-shopee-capture]";
const TRANSITION_LOG_PREFIX = "[shopee-worker-transition]";
const LIFECYCLE_LOG_PREFIX = "[shopee-capture-lifecycle]";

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

/**
 * Temporary, production-safe capture-lifecycle diagnostics added to trace
 * per-item tab/session ownership end-to-end (alternating CAPTURE_IDENTITY_
 * MISMATCH investigation). `queueIndex`/`captureAttempt` are derived locally
 * (see recordLifecycleAttempt) purely for log correlation — never persisted
 * anywhere outside chrome.storage.session, never sent to any server.
 *
 * shopId/itemId ARE included here, unlike logTransition above — the whole
 * point of this diagnostic is comparing EXPECTED vs ACTUAL Shopee identity
 * per capture to find exactly where they diverge. Never the affiliate URL
 * or any query/tracking string.
 */
function logLifecycle(event, fields = {}) {
  const parts = [`event=${event}`];

  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined || value === null) {
      continue;
    }

    parts.push(`${key}=${value}`);
  }

  console.log(LIFECYCLE_LOG_PREFIX, parts.join(" "));
}

/**
 * -----------------------------------------------------------------------------
 * Storage serialization (task section 4: "check for off-by-one state...
 * item N cleanup mutates state belonging to item N+1")
 * -----------------------------------------------------------------------------
 * Every handler below that touches `chrome.storage.session` does a
 * read-full-map -> mutate -> write-full-map cycle. `chrome.runtime.onMessage`
 * can invoke this service worker's listeners for genuinely concurrent
 * incoming messages (e.g. a delayed CAPTURE_ABORT for the previous item
 * arriving while the next item's CAPTURE_START is already being processed —
 * see useShopeeCapture.ts's RESULT_TIMEOUT_MS backstop, which can set the
 * admin UI to "failed" and let the queue advance to the next item BEFORE its
 * own CAPTURE_ABORT message has even been sent). Without serialization, two
 * such cycles can interleave: one handler's write can be based on a map
 * snapshot taken before the other handler's write landed, silently
 * clobbering it (a classic lost-update bug) — which could either erase a
 * just-registered session, or resurrect a just-retired one.
 *
 * `withStorageLock` is a minimal promise-chain mutex: every locked operation
 * queues behind the previous one, so no two read-modify-write cycles on
 * `STORAGE_KEY`/`WORKER_STORAGE_KEY`/`LIFECYCLE_STATE_KEY` are ever in
 * flight at the same time, regardless of how the underlying chrome.* calls
 * interleave. `handleCaptureQuery` (read-only, already tab-scoped, already
 * retried by the content script) deliberately stays OUTSIDE the lock so a
 * long-running item's setup/teardown never delays another tab's identity
 * query.
 */
let storageLock = Promise.resolve();

function withStorageLock(task) {
  const run = storageLock.then(task, task);

  storageLock = run.then(
    () => undefined,
    () => undefined
  );

  return run;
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
 * Dedicated capture WORKER WINDOW, with a FRESH CAPTURE TAB per item, and a
 * NEUTRAL PLACEHOLDER TAB between items (task section 5)
 * -----------------------------------------------------------------------------
 * Root cause of "capture only works if the admin manually clicks the Shopee
 * tab": a background tab (`active: false`) inside the admin's own window is
 * a non-active tab, so Chrome's Page Visibility API reports it as
 * `document.visibilityState === "hidden"` for as long as it stays
 * backgrounded. Fixed by giving the Shopee tab its own dedicated, unfocused
 * WINDOW (`chrome.windows.create({focused: false})`) — Page Visibility only
 * cares about active-tab-ness within a tab's own window, not whether that
 * window itself has OS focus, so the Shopee tab reports `visibilityState:
 * "visible"` while the admin's Cheapskit window keeps real OS focus.
 *
 * A SEPARATE production bug then surfaced: reusing ONE tab across items via
 * `chrome.tabs.update(workerTabId, {url: nextAffiliateUrl})` produced
 * alternating CAPTURE_IDENTITY_MISMATCH/CAPTURE_TIMEOUT even after a bounded
 * in-session retry was added for transitional mismatches. That reuse design
 * was retired in favour of a completely FRESH TAB per item — new tabId, new
 * content-script injection, new DOM, new hydration lifecycle.
 *
 * The alternating symptom then RESURFACED even with fresh tabs. Task
 * section 2's audit ("check whether closing the previous tab can... affect
 * the next content-script session") pointed at the ordering the fresh-tab
 * design still used: the PREVIOUS item's tab was closed only AFTER the
 * NEXT item's tab was created and made active — a deliberate, unavoidable
 * OVERLAP window (to never leave the worker window with zero tabs), during
 * which the previous item's already-retired-but-still-open Shopee tab and
 * the new item's brand-new Shopee tab coexisted in the same window. Neither
 * `handleCaptureResult` nor `handleCaptureAbort` verified WHICH tab a
 * message actually came from (only `message.captureId` was checked) — so
 * this overlap window was the one place a message misattribution between
 * adjacent items' sessions was structurally possible.
 *
 * Fix (task section 5's own suggested pattern): decouple "finish item N"
 * from "start item N+1" in time. The moment an item reaches a terminal
 * capture state (handleCaptureResult/handleCaptureAbort), its Shopee tab is
 * IMMEDIATELY replaced with a neutral `about:blank` placeholder tab — never
 * left open "until the next item needs the window." `openFreshCaptureTab`
 * then only ever has to close a harmless placeholder (never a previous
 * product's still-live tab) when the next item starts. This makes it
 * structurally impossible for two Shopee-content-script-eligible tabs to
 * ever coexist in the worker window — `about:blank` matches none of this
 * extension's `content_scripts` patterns, so the placeholder never runs
 * `content/shopee-capture.js` at all.
 *
 * ONE worker WINDOW is still created per bulk-queue run and reused for the
 * whole batch — only the TAB inside it changes. The worker window itself is
 * closed only by handleCaptureQueueComplete (queue finished/cancelled) or
 * the defensive chrome.tabs.onRemoved/chrome.windows.onRemoved listeners
 * below — never by a single item's own result/abort.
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

/**
 * Derives (and persists) this call's `queueIndex` (first-seen ordinal
 * position of this queueItemId within the current batch) and
 * `captureAttempt` (how many times CAPTURE_START has now been issued for
 * this exact queueItemId — covers both automatic retries and any
 * theoretical race-triggered re-entry) — diagnostics-only, never read by
 * any capture decision.
 */
async function recordLifecycleAttempt(queueItemId) {
  if (!queueItemId) {
    return { queueIndex: null, captureAttempt: 1 };
  }

  const stored = await chrome.storage.session.get(LIFECYCLE_STATE_KEY);
  const state = stored[LIFECYCLE_STATE_KEY] ?? { queueIndexByItem: {}, nextQueueIndex: 0, attemptCounts: {} };

  let queueIndex = state.queueIndexByItem[queueItemId];

  if (queueIndex === undefined) {
    queueIndex = state.nextQueueIndex;
    state.queueIndexByItem = { ...state.queueIndexByItem, [queueItemId]: queueIndex };
    state.nextQueueIndex += 1;
  }

  const captureAttempt = (state.attemptCounts[queueItemId] ?? 0) + 1;

  state.attemptCounts = { ...state.attemptCounts, [queueItemId]: captureAttempt };

  await chrome.storage.session.set({ [LIFECYCLE_STATE_KEY]: state });

  return { queueIndex, captureAttempt };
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

/** Best-effort — a manual close, an already-torn-down tab, or a race with cleanup is never an error. */
async function closeCaptureTab(tabId) {
  if (typeof tabId !== "number") {
    return;
  }

  try {
    await chrome.tabs.remove(tabId);
    logStage(null, "CAPTURE_TAB_CLOSED", "tabId=" + tabId);
    logLifecycle("TAB_CLOSED", { captureTabId: tabId });
  } catch {
    // Already closed — nothing further to do.
  }
}

/**
 * Returns `{ workerWindowId, workerTabId, adminWindowId }` for THIS item's
 * capture — a completely FRESH tab every time, inside the ONE worker window
 * that's reused for the whole batch. `existing.captureTabId` is, by
 * construction (see retireCaptureTabToPlaceholder below), either `null`
 * (first item) or a neutral placeholder tab — never a previous item's live
 * Shopee tab — so closing it here can never race with, or be confused for,
 * a previous item's capture session.
 */
async function openFreshCaptureTab(affiliateUrl, adminTabId, queueItemId, captureId, lifecycle) {
  const existing = await readWorkerState();

  if (existing && (await windowExists(existing.workerWindowId))) {
    logLifecycle("TAB_CREATED", {
      queueIndex: lifecycle.queueIndex,
      queueItemId: queueItemId ? shortId(queueItemId) : undefined,
      captureAttempt: lifecycle.captureAttempt,
      captureId: shortId(captureId),
      workerWindowId: existing.workerWindowId,
      priorTabId: existing.captureTabId ?? null,
    });

    // New tab created FIRST, made active, THEN the previous item's
    // placeholder (never a live product tab — see this module's own
    // top-of-file doc) is closed. Never the other order: closing a
    // window's LAST remaining tab closes the whole window, which would
    // silently force a second worker window to be created for this item.
    const createdTab = await chrome.tabs.create({ windowId: existing.workerWindowId, url: affiliateUrl, active: true });

    await restoreAdminFocus(existing.adminWindowId);
    logStage(null, "WORKER_WINDOW_REUSED", "windowId=" + existing.workerWindowId);
    logStage(null, "CAPTURE_TAB_CREATED", "tabId=" + createdTab.id);
    logLifecycle("TAB_CREATED", {
      queueIndex: lifecycle.queueIndex,
      queueItemId: queueItemId ? shortId(queueItemId) : undefined,
      captureAttempt: lifecycle.captureAttempt,
      captureId: shortId(captureId),
      workerWindowId: existing.workerWindowId,
      captureTabId: createdTab.id,
    });
    logTransition({ fromItem: existing.lastQueueItemId ?? null, toItem: queueItemId, stage: "NAVIGATION_STARTED" });

    await closeCaptureTab(existing.captureTabId);

    const updated = { ...existing, captureTabId: createdTab.id, lastQueueItemId: queueItemId };

    await writeWorkerState(updated);

    return { workerWindowId: updated.workerWindowId, workerTabId: createdTab.id, adminWindowId: updated.adminWindowId };
  }

  const adminTab = await chrome.tabs.get(adminTabId);
  const adminWindowId = adminTab.windowId;

  // The worker window's OWN initial tab IS this first item's capture tab —
  // no separate placeholder tab is needed for item 1 (Chrome does not
  // require one; passing a real `url` here makes it the window's first and
  // only tab).
  const createdWindow = await chrome.windows.create({ url: affiliateUrl, focused: false, type: "normal" });
  const captureTabId = createdWindow.tabs && createdWindow.tabs[0] ? createdWindow.tabs[0].id : null;

  await restoreAdminFocus(adminWindowId);
  logStage(null, "WORKER_WINDOW_CREATED", "windowId=" + createdWindow.id);
  logStage(null, "CAPTURE_TAB_CREATED", "tabId=" + captureTabId);
  logLifecycle("TAB_CREATED", {
    queueIndex: lifecycle.queueIndex,
    queueItemId: queueItemId ? shortId(queueItemId) : undefined,
    captureAttempt: lifecycle.captureAttempt,
    captureId: shortId(captureId),
    workerWindowId: createdWindow.id,
    captureTabId,
  });
  logTransition({ fromItem: null, toItem: queueItemId, stage: "NAVIGATION_STARTED" });

  const workerState = { workerWindowId: createdWindow.id, captureTabId, adminWindowId, adminTabId, lastQueueItemId: queueItemId };

  await writeWorkerState(workerState);

  return { workerWindowId: workerState.workerWindowId, workerTabId: captureTabId, adminWindowId };
}

/**
 * Task section 5's placeholder-tab pattern — called the moment an item's
 * capture session reaches a terminal state (success, failure, or abort),
 * BEFORE the next item's CAPTURE_START can possibly be processed (this
 * runs inside the same storage-locked handler that already retired the
 * session). Creates a neutral `about:blank` tab first, then closes the
 * just-finished item's real Shopee tab — same "create new before closing
 * old" ordering as openFreshCaptureTab, so the worker window is never left
 * with zero tabs. Best-effort: a failure here never fails the overall
 * result/abort handling — the next item's openFreshCaptureTab already
 * treats a stale/already-gone `captureTabId` as a harmless no-op.
 */
async function retireCaptureTabToPlaceholder(finishedTabId, queueItemId) {
  try {
    const worker = await readWorkerState();

    if (!worker || !(await windowExists(worker.workerWindowId))) {
      return;
    }

    const placeholder = await chrome.tabs.create({ windowId: worker.workerWindowId, url: "about:blank", active: true });

    logStage(null, "PLACEHOLDER_TAB_CREATED", "tabId=" + placeholder.id + (queueItemId ? " forItem=" + shortId(queueItemId) : ""));

    if (typeof finishedTabId === "number" && finishedTabId !== placeholder.id) {
      await closeCaptureTab(finishedTabId);
    }

    await writeWorkerState({ ...worker, captureTabId: placeholder.id });
  } catch {
    // Best-effort — see this function's own doc above.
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

  const normalizedQueueItemId = typeof queueItemId === "string" && queueItemId.length > 0 ? queueItemId : null;

  await withStorageLock(async () => {
    const lifecycle = await recordLifecycleAttempt(normalizedQueueItemId);

    // Section 5 fix: the session MUST exist in storage BEFORE the Shopee tab
    // is created — otherwise the new tab's content script can query for an
    // active session (immediately on injection) before this write has
    // completed, and find nothing. `shopeeTabId` starts null here precisely
    // because we don't have it yet; it is attached in a SECOND write right
    // after chrome.tabs.create() resolves, below.
    let sessions = pruneStaleSessions(await readSessions());

    sessions[captureId] = {
      ...buildSession({ shopId: shopId ?? null, itemId: itemId ?? null, adminTabId, queueItemId: normalizedQueueItemId }),
      queueIndex: lifecycle.queueIndex,
      captureAttempt: lifecycle.captureAttempt,
    };
    await writeSessions(sessions);
    console.log(LOG_PREFIX, "session_saved");
    logTransition({ toItem: normalizedQueueItemId, nextSession: captureId, stage: "NEW_SESSION_CREATED" });

    // Dedicated worker WINDOW, reused across the whole batch, with a FRESH
    // capture TAB for every item (see openFreshCaptureTab's own doc).
    const worker = await openFreshCaptureTab(affiliateUrl, adminTabId, normalizedQueueItemId, captureId, lifecycle);

    console.log(LOG_PREFIX, "shopee_tab_ready", "tabId=" + worker.workerTabId);
    logStage(captureId, "TAB_CREATED", "tabId=" + worker.workerTabId);

    sessions = attachShopeeTabId(await readSessions(), captureId, worker.workerTabId);
    await writeSessions(sessions);

    logLifecycle("SESSION_REGISTERED", {
      queueIndex: lifecycle.queueIndex,
      queueItemId: normalizedQueueItemId ? shortId(normalizedQueueItemId) : undefined,
      captureAttempt: lifecycle.captureAttempt,
      captureId: shortId(captureId),
      workerWindowId: worker.workerWindowId,
      captureTabId: worker.workerTabId,
      expectedShopId: shopId ?? null,
      expectedItemId: itemId ?? null,
    });

    sendResponse({ ok: true });
  });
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

export async function handleCaptureResult(message, sender, sendResponse) {
  const { captureId, status, facts, actualShopId, actualItemId } = message;

  console.log(LOG_PREFIX, "capture_result_received", "status=" + status);

  await withStorageLock(async () => {
    const sessions = await readSessions();
    const session = sessions[captureId];

    if (!session) {
      // Cross-item worker-tab race fix (task section 3: "a CAPTURE_RESULT
      // from an old session must NEVER affect a newer queue item"). By
      // construction, `sessions` is keyed by captureId — a fresh
      // crypto.randomUUID() per item (useShopeeCapture.ts) — so a result
      // arriving for an already-retired captureId can NEVER match a newer
      // item's session, no matter how late it arrives. Already delivered
      // (or expired) — a duplicate/stale report is a safe no-op, never a
      // second delivery to the admin tab, and never fails whatever item is
      // CURRENTLY active.
      logTransition({ previousSession: captureId, stage: "STALE_RESULT_IGNORED" });
      sendResponse({ ok: false, reason: "No matching capture session (already completed or expired)." });

      return;
    }

    // Task section 3: strict ownership — a captureId match alone is not
    // enough. The tab that actually SENT this result must be the exact
    // tab this session's setup attached (session.shopeeTabId, written by
    // attachShopeeTabId once chrome.tabs.create() resolved). A message
    // whose sender.tab.id disagrees can never be trusted, no matter how
    // its captureId happens to line up — this is what closes the residual
    // risk in the (now-eliminated, but not assumed-impossible) tab-overlap
    // window this module's own top-of-file doc describes.
    const senderTabId = sender && sender.tab && sender.tab.id;

    if (typeof senderTabId !== "number" || senderTabId !== session.shopeeTabId) {
      logLifecycle("SESSION_COMPLETED", {
        queueIndex: session.queueIndex,
        queueItemId: session.queueItemId ? shortId(session.queueItemId) : undefined,
        captureAttempt: session.captureAttempt,
        captureId: shortId(captureId),
        captureTabId: session.shopeeTabId,
        senderTabId,
        outcome: "TAB_OWNERSHIP_MISMATCH",
      });
      logTransition({ previousSession: captureId, stage: "STALE_RESULT_IGNORED" });
      sendResponse({ ok: false, reason: "Capture result did not originate from the expected tab." });

      return;
    }

    logLifecycle("CONTENT_CAPTURE_RECEIVED", {
      queueIndex: session.queueIndex,
      queueItemId: session.queueItemId ? shortId(session.queueItemId) : undefined,
      captureAttempt: session.captureAttempt,
      captureId: shortId(captureId),
      captureTabId: session.shopeeTabId,
      expectedShopId: session.shopId,
      expectedItemId: session.itemId,
      actualShopId: actualShopId ?? (facts ? facts.shopId : undefined),
      actualItemId: actualItemId ?? (facts ? facts.itemId : undefined),
      status,
    });

    await writeSessions(removeSession(sessions, captureId));
    logTransition({ fromItem: session.queueItemId ?? null, previousSession: captureId, stage: "SESSION_RETIRED" });
    logLifecycle("SESSION_COMPLETED", {
      queueIndex: session.queueIndex,
      queueItemId: session.queueItemId ? shortId(session.queueItemId) : undefined,
      captureAttempt: session.captureAttempt,
      captureId: shortId(captureId),
      outcome: status,
    });
    logLifecycle("SESSION_RETIRED", {
      queueIndex: session.queueIndex,
      queueItemId: session.queueItemId ? shortId(session.queueItemId) : undefined,
      captureAttempt: session.captureAttempt,
      captureId: shortId(captureId),
    });

    // Task section 5: the just-finished tab is retired to a neutral
    // placeholder IMMEDIATELY — never left open "until the next item needs
    // the window." See retireCaptureTabToPlaceholder's own doc.
    await retireCaptureTabToPlaceholder(session.shopeeTabId, session.queueItemId);

    try {
      // actualShopId/actualItemId (only ever populated for
      // CAPTURE_IDENTITY_MISMATCH — see capture-session.js) are forwarded
      // on, same as `facts`, purely as diagnostics for the file-import
      // identity hardening's own [shopee-file-item] log
      // (shopee-queue-controller.ts) — never consulted by any capture
      // decision here.
      await chrome.tabs.sendMessage(session.adminTabId, { type: "CAPTURE_RESULT", captureId, status, facts, actualShopId, actualItemId });
      sendResponse({ ok: true });
    } catch {
      // The admin tab may have been closed/navigated away — nothing further
      // to do; never throws back into the Shopee tab's content script.
      sendResponse({ ok: false, reason: "Could not reach the original Cheapskit admin tab." });
    }
  });
}

/**
 * The admin tab's own RESULT_TIMEOUT_MS backstop (useShopeeCapture.ts) has
 * fired — the content script never reported a terminal result in time.
 * Cleans up the orphaned session/tab so a timed-out item never leaves a
 * Shopee tab open. A safe no-op if the session already completed normally
 * in the meantime (the race is harmless either way — whichever side acts
 * first wins, and this handler never throws back to the caller for an
 * already-gone session).
 */
export async function handleCaptureAbort(message, sender, sendResponse) {
  const { captureId } = message;

  console.log(LOG_PREFIX, "capture_abort_received");

  await withStorageLock(async () => {
    const sessions = await readSessions();
    const session = sessions[captureId];

    if (!session) {
      logTransition({ previousSession: captureId, stage: "STALE_RESULT_IGNORED" });
      sendResponse({ ok: true });

      return;
    }

    // Ownership check analogous to handleCaptureResult's above: an abort is
    // sent by the ADMIN tab (not the Shopee tab), so its expected origin is
    // session.adminTabId. A stray abort from a different tab can never
    // retire a session it didn't start.
    const senderTabId = sender && sender.tab && sender.tab.id;

    if (typeof senderTabId === "number" && senderTabId !== session.adminTabId) {
      logTransition({ previousSession: captureId, stage: "STALE_RESULT_IGNORED" });
      sendResponse({ ok: false, reason: "Abort did not originate from the expected admin tab." });

      return;
    }

    await writeSessions(removeSession(sessions, captureId));
    logTransition({ fromItem: session.queueItemId ?? null, previousSession: captureId, stage: "SESSION_RETIRED" });
    logLifecycle("SESSION_COMPLETED", {
      queueIndex: session.queueIndex,
      queueItemId: session.queueItemId ? shortId(session.queueItemId) : undefined,
      captureAttempt: session.captureAttempt,
      captureId: shortId(captureId),
      outcome: "ABORTED",
    });
    logLifecycle("SESSION_RETIRED", {
      queueIndex: session.queueIndex,
      queueItemId: session.queueItemId ? shortId(session.queueItemId) : undefined,
      captureAttempt: session.captureAttempt,
      captureId: shortId(captureId),
    });

    // Same immediate placeholder-swap as handleCaptureResult — a per-item
    // abort (deadline elapsed for THIS item, or an automatic retry giving
    // up on this attempt) never closes the worker window itself.
    await retireCaptureTabToPlaceholder(session.shopeeTabId, session.queueItemId);

    sendResponse({ ok: true });
  });
}

/**
 * Sent once by the admin page's queue controller when a whole batch has
 * genuinely finished (no items left pending), was explicitly cancelled/
 * reset, or hit a fatal queue-level error — never per-item (task: "close
 * worker window on: queue complete, queue cancelled, fatal queue error").
 * Idempotent: a safe no-op if no worker window exists.
 */
export async function handleCaptureQueueComplete(_message, _sender, sendResponse) {
  await withStorageLock(async () => {
    const worker = await readWorkerState();

    if (worker) {
      await closeWorkerWindow(worker.workerWindowId);
      await clearWorkerState();
    }

    await chrome.storage.session.set({ [LIFECYCLE_STATE_KEY]: null });

    sendResponse?.({ ok: true });
  });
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
