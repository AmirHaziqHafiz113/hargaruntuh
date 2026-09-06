/* global chrome */
"use strict";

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
 */

const STORAGE_KEY = "cheapskitShopeeCaptures";
const SESSION_MAX_AGE_MS = 2 * 60 * 1000;

async function readSessions() {
  const stored = await chrome.storage.session.get(STORAGE_KEY);

  return stored[STORAGE_KEY] ?? {};
}

async function writeSessions(sessions) {
  await chrome.storage.session.set({ [STORAGE_KEY]: sessions });
}

/** Drops any capture session older than SESSION_MAX_AGE_MS — defensive tidy-up only; every normal session is already deleted as soon as its result is delivered. */
function pruneStaleSessions(sessions) {
  const now = Date.now();
  const fresh = {};

  for (const [captureId, session] of Object.entries(sessions)) {
    if (now - session.createdAt < SESSION_MAX_AGE_MS) {
      fresh[captureId] = session;
    }
  }

  return fresh;
}

async function handleCaptureStart(message, sender, sendResponse) {
  const { captureId, shopId, itemId, affiliateUrl } = message;

  if (typeof captureId !== "string" || typeof shopId !== "string" || typeof itemId !== "string" || typeof affiliateUrl !== "string") {
    sendResponse({ ok: false, reason: "Malformed capture-start message." });

    return;
  }

  const adminTabId = sender.tab && sender.tab.id;

  if (typeof adminTabId !== "number") {
    sendResponse({ ok: false, reason: "No originating admin tab." });

    return;
  }

  const tab = await chrome.tabs.create({ url: affiliateUrl });

  const sessions = pruneStaleSessions(await readSessions());

  sessions[captureId] = {
    shopId,
    itemId,
    adminTabId,
    shopeeTabId: tab.id,
    createdAt: Date.now(),
  };

  await writeSessions(sessions);

  sendResponse({ ok: true });
}

async function handleCaptureQuery(_message, sender, sendResponse) {
  const tabId = sender.tab && sender.tab.id;

  if (typeof tabId !== "number") {
    sendResponse({ active: false });

    return;
  }

  const sessions = await readSessions();
  const entry = Object.entries(sessions).find(([, session]) => session.shopeeTabId === tabId);

  if (!entry) {
    sendResponse({ active: false });

    return;
  }

  const [captureId, session] = entry;

  sendResponse({ active: true, captureId, shopId: session.shopId, itemId: session.itemId });
}

async function handleCaptureResult(message, _sender, sendResponse) {
  const { captureId, status, facts } = message;

  const sessions = await readSessions();
  const session = sessions[captureId];

  if (!session) {
    sendResponse({ ok: false, reason: "No matching capture session (already completed or expired)." });

    return;
  }

  delete sessions[captureId];
  await writeSessions(sessions);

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
