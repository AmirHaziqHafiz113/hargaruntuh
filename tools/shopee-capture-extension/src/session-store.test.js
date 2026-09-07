import { describe, expect, it } from "vitest";

import { attachShopeeTabId, buildSession, findSessionByShopeeTabId, pruneStaleSessions, removeSession, SESSION_MAX_AGE_MS } from "./session-store";

describe("buildSession", () => {
  it("A: is created with shopeeTabId null — BEFORE any tab exists, so it can be saved to storage before chrome.tabs.create() is ever called", () => {
    const session = buildSession({ shopId: "123", itemId: "456", adminTabId: 7, now: 1000 });

    expect(session).toEqual({ shopId: "123", itemId: "456", adminTabId: 7, queueItemId: null, shopeeTabId: null, createdAt: 1000 });
  });

  it("stores queueItemId when the caller supplies one (used only for transition diagnostics — never for capture logic)", () => {
    const session = buildSession({ shopId: "123", itemId: "456", adminTabId: 7, queueItemId: "queue-item-9", now: 1000 });

    expect(session.queueItemId).toBe("queue-item-9");
  });
});

describe("attachShopeeTabId", () => {
  it("B: associates the resolved tab id after chrome.tabs.create() resolves", () => {
    const sessions = { cap1: buildSession({ shopId: "1", itemId: "2", adminTabId: 7, now: 1000 }) };

    const updated = attachShopeeTabId(sessions, "cap1", 42);

    expect(updated.cap1).toMatchObject({ shopeeTabId: 42 });
    expect(findSessionByShopeeTabId(updated, 42)).toMatchObject({ captureId: "cap1" });
  });

  it("is a no-op when the session no longer exists (already completed/expired)", () => {
    const result = attachShopeeTabId({}, "missing", 42);

    expect(result).toEqual({});
  });
});

describe("findSessionByShopeeTabId", () => {
  it("C: a session with no tab id yet (shopeeTabId: null) never matches any real tab id — closing the create-tab race rather than papering over it with a coincidental match", () => {
    const sessions = { cap1: buildSession({ shopId: "1", itemId: "2", adminTabId: 7, now: 1000 }) };

    expect(findSessionByShopeeTabId(sessions, 42)).toBeNull();
  });

  it("finds the session once its tab id is attached", () => {
    let sessions = { cap1: buildSession({ shopId: "1", itemId: "2", adminTabId: 7, now: 1000 }) };
    sessions = attachShopeeTabId(sessions, "cap1", 42);

    expect(findSessionByShopeeTabId(sessions, 42)).toEqual({ captureId: "cap1", session: sessions.cap1 });
  });
});

describe("pruneStaleSessions", () => {
  it("drops sessions older than SESSION_MAX_AGE_MS", () => {
    const sessions = {
      fresh: buildSession({ shopId: "1", itemId: "2", adminTabId: 7, now: 1000 }),
      stale: buildSession({ shopId: "3", itemId: "4", adminTabId: 8, now: 1000 - SESSION_MAX_AGE_MS - 1 }),
    };

    const pruned = pruneStaleSessions(sessions, 1000);

    expect(Object.keys(pruned)).toEqual(["fresh"]);
  });
});

describe("removeSession", () => {
  it("H: removing a session twice is a safe no-op the second time — the basis for 'reload/navigation never produces a duplicate result'", () => {
    const sessions = { cap1: buildSession({ shopId: "1", itemId: "2", adminTabId: 7, now: 1000 }) };

    const once = removeSession(sessions, "cap1");
    const twice = removeSession(once, "cap1");

    expect(once).toEqual({});
    expect(twice).toEqual({});
  });

  it("never mutates the input map", () => {
    const sessions = { cap1: buildSession({ shopId: "1", itemId: "2", adminTabId: 7, now: 1000 }) };

    removeSession(sessions, "cap1");

    expect(sessions).toHaveProperty("cap1");
  });
});
