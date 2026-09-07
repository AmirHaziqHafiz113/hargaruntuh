/**
 * Pure capture-session storage logic for background.js — separated out so
 * the session bookkeeping (create/attach-tab/prune/lookup/remove) is
 * testable without a real `chrome.storage.session`.
 *
 * Every function here is a plain, synchronous transform over a
 * `{ [captureId]: session }` map — background.js owns the actual
 * `chrome.storage.session.get/set` calls around these.
 */

export const SESSION_MAX_AGE_MS = 2 * 60 * 1000;

/**
 * A freshly-started session, BEFORE the Shopee tab exists yet —
 * `shopeeTabId: null` is deliberate: this is written to storage and
 * awaited to completion BEFORE `chrome.tabs.create()` is ever called (see
 * background.js's handleCaptureStart), closing the race where the new
 * tab's content script could query for an active session before storage
 * had anything to find.
 */
export function buildSession({ shopId, itemId, adminTabId, queueItemId = null, now = Date.now() }) {
  return { shopId, itemId, adminTabId, queueItemId, shopeeTabId: null, createdAt: now };
}

/** Attaches the now-known Shopee tab id to an existing session — a no-op (returns `sessions` unchanged) if the session no longer exists (already completed/expired). */
export function attachShopeeTabId(sessions, captureId, shopeeTabId) {
  if (!sessions[captureId]) {
    return sessions;
  }

  return { ...sessions, [captureId]: { ...sessions[captureId], shopeeTabId } };
}

/** Drops any session older than SESSION_MAX_AGE_MS — defensive tidy-up only; a normal session is already removed the moment its result is delivered (see removeSession). */
export function pruneStaleSessions(sessions, now = Date.now()) {
  const fresh = {};

  for (const [captureId, session] of Object.entries(sessions)) {
    if (now - session.createdAt < SESSION_MAX_AGE_MS) {
      fresh[captureId] = session;
    }
  }

  return fresh;
}

/** The one active session for a given Shopee tab id, or null. A session with `shopeeTabId: null` (tab not yet associated) never matches any real tab id. */
export function findSessionByShopeeTabId(sessions, tabId) {
  const entry = Object.entries(sessions).find(([, session]) => session.shopeeTabId === tabId);

  return entry ? { captureId: entry[0], session: entry[1] } : null;
}

export function removeSession(sessions, captureId) {
  const next = { ...sessions };

  delete next[captureId];

  return next;
}
