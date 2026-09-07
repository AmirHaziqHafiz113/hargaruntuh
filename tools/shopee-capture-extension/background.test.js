import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let handleCaptureStart;
let handleCaptureQuery;
let handleCaptureResult;
let handleCaptureAbort;
let handleCaptureQueueComplete;
let handleRecheckAlarm;
let registerRecheckAlarm;
let chromeMock;
let sessionStorage;
let localStorage;
let freshTabIdCounter;

function nextFreshTabId() {
  freshTabIdCounter += 1;

  return freshTabIdCounter;
}

/** Default: the admin tab lives in window 1; the first worker window created gets id 5001 with a single (first-item) tab id 555. Subsequent chrome.tabs.create() calls return 556, 557, ... unless a test overrides them. */
async function loadBackground() {
  vi.resetModules();

  sessionStorage = {};
  localStorage = {};
  freshTabIdCounter = 555;

  chromeMock = {
    storage: {
      session: {
        get: vi.fn(async (key) => ({ [key]: sessionStorage[key] })),
        set: vi.fn(async (obj) => {
          Object.assign(sessionStorage, obj);
        }),
      },
      local: {
        get: vi.fn(async (key) => ({ [key]: localStorage[key] })),
        set: vi.fn(async (obj) => {
          Object.assign(localStorage, obj);
        }),
        remove: vi.fn(async (key) => {
          delete localStorage[key];
        }),
      },
    },
    tabs: {
      get: vi.fn(async (tabId) => ({ id: tabId, windowId: 1 })),
      // Each fresh capture tab (task Part A: "fresh tab per item") gets a
      // distinct, monotonically increasing id by default — mirrors real
      // Chrome, and lets tests assert 3 different tabIds across 3 items.
      create: vi.fn(async () => ({ id: nextFreshTabId() })),
      update: vi.fn(async () => undefined),
      remove: vi.fn(async () => undefined),
      sendMessage: vi.fn(async () => undefined),
      query: vi.fn(async () => []),
      onUpdated: { addListener: vi.fn() },
      onRemoved: { addListener: vi.fn() },
    },
    windows: {
      create: vi.fn(async () => ({ id: 5001, tabs: [{ id: 555 }] })),
      update: vi.fn(async () => undefined),
      remove: vi.fn(async () => undefined),
      get: vi.fn(async () => ({ id: 5001 })),
      onRemoved: { addListener: vi.fn() },
    },
    runtime: {
      onMessage: { addListener: vi.fn() },
      onInstalled: { addListener: vi.fn() },
      onStartup: { addListener: vi.fn() },
    },
    alarms: {
      create: vi.fn(),
      onAlarm: { addListener: vi.fn() },
    },
  };

  vi.stubGlobal("chrome", chromeMock);

  const backgroundModule = await import("./background.js");

  ({
    handleCaptureStart,
    handleCaptureQuery,
    handleCaptureResult,
    handleCaptureAbort,
    handleCaptureQueueComplete,
    handleRecheckAlarm,
    registerRecheckAlarm,
  } = backgroundModule);
}

beforeEach(async () => {
  await loadBackground();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function makeSender(tabId) {
  return { tab: { id: tabId } };
}

describe("handleCaptureStart", () => {
  it("A: saves the session to storage BEFORE opening the worker window", async () => {
    const sendResponse = vi.fn();

    await handleCaptureStart(
      { captureId: "cap1", shopId: "123", itemId: "456", affiliateUrl: "https://s.shopee.com.my/abc" },
      makeSender(1 /* admin tab */),
      sendResponse
    );

    const setOrder = chromeMock.storage.session.set.mock.invocationCallOrder[0];
    const createOrder = chromeMock.windows.create.mock.invocationCallOrder[0];

    expect(setOrder).toBeLessThan(createOrder);
    expect(sendResponse).toHaveBeenCalledWith({ ok: true });
  });

  it("B: associates the resolved worker tab id after chrome.windows.create() resolves", async () => {
    chromeMock.windows.create.mockResolvedValueOnce({ id: 5001, tabs: [{ id: 555 }] });

    await handleCaptureStart(
      { captureId: "cap1", shopId: "123", itemId: "456", affiliateUrl: "https://s.shopee.com.my/abc" },
      makeSender(1),
      vi.fn()
    );

    const stored = sessionStorage.cheapskitShopeeCaptures.cap1;

    expect(stored.shopeeTabId).toBe(555);
    expect(stored.adminTabId).toBe(1);
  });

  it("task11-B: a freshly-opened worker tab that hasn't reported a result yet is never closed", async () => {
    await handleCaptureStart(
      { captureId: "cap1", shopId: "123", itemId: "456", affiliateUrl: "https://s.shopee.com.my/abc" },
      makeSender(1),
      vi.fn()
    );

    // No CAPTURE_RESULT/CAPTURE_ABORT/CAPTURE_QUEUE_COMPLETE has arrived —
    // only handleCaptureQueueComplete and the defensive onRemoved listeners
    // ever close the worker window, and none has fired.
    expect(chromeMock.tabs.remove).not.toHaveBeenCalled();
    expect(chromeMock.windows.remove).not.toHaveBeenCalled();
  });

  it("never includes the affiliate URL in the stored session", async () => {
    await handleCaptureStart(
      { captureId: "cap1", shopId: "123", itemId: "456", affiliateUrl: "https://s.shopee.com.my/super-secret-token" },
      makeSender(1),
      vi.fn()
    );

    expect(JSON.stringify(sessionStorage)).not.toContain("super-secret-token");
  });

  it("task Part 10: diagnostic stage logs never contain the affiliate URL either", async () => {
    const logSpy = vi.spyOn(console, "log");

    await handleCaptureStart(
      { captureId: "cap1", shopId: "123", itemId: "456", affiliateUrl: "https://s.shopee.com.my/super-secret-token" },
      makeSender(1),
      vi.fn()
    );

    const loggedText = logSpy.mock.calls.map((call) => call.join(" ")).join("\n");

    expect(loggedText).not.toContain("super-secret-token");
    expect(loggedText).toContain("TAB_CREATED");

    logSpy.mockRestore();
  });

  it("rejects a malformed message without opening a worker window", async () => {
    const sendResponse = vi.fn();

    await handleCaptureStart({ captureId: "cap1" }, makeSender(1), sendResponse);

    expect(chromeMock.windows.create).not.toHaveBeenCalled();
    expect(sendResponse).toHaveBeenCalledWith(expect.objectContaining({ ok: false }));
  });

  it("D: accepts a DISCOVER_IDENTITY_CAPTURE start (shopId/itemId both null) and opens the original affiliate URL", async () => {
    const sendResponse = vi.fn();

    await handleCaptureStart(
      { captureId: "cap1", shopId: null, itemId: null, affiliateUrl: "https://s.shopee.com.my/9zxWtA5oTZ" },
      makeSender(1),
      sendResponse
    );

    expect(chromeMock.windows.create).toHaveBeenCalledWith({
      url: "https://s.shopee.com.my/9zxWtA5oTZ",
      focused: false,
      type: "normal",
    });
    expect(sendResponse).toHaveBeenCalledWith({ ok: true });
    expect(sessionStorage.cheapskitShopeeCaptures.cap1).toMatchObject({ shopId: null, itemId: null });
  });

  it("F: opens the worker window unfocused — never steals OS focus from the admin (task Part A section 5)", async () => {
    await handleCaptureStart(
      { captureId: "cap1", shopId: "123", itemId: "456", affiliateUrl: "https://s.shopee.com.my/abc" },
      makeSender(1),
      vi.fn()
    );

    expect(chromeMock.windows.create).toHaveBeenCalledWith(expect.objectContaining({ focused: false }));
  });

  it("rejects a mixed-identity start — one of shopId/itemId present, the other missing", async () => {
    const sendResponse = vi.fn();

    await handleCaptureStart(
      { captureId: "cap1", shopId: "123", itemId: null, affiliateUrl: "https://s.shopee.com.my/abc" },
      makeSender(1),
      sendResponse
    );

    expect(chromeMock.windows.create).not.toHaveBeenCalled();
    expect(sendResponse).toHaveBeenCalledWith(expect.objectContaining({ ok: false }));
  });
});

describe("handleCaptureStart — dedicated worker window (task Issue 1)", () => {
  it("A: creates ONE dedicated, unfocused worker window (type: normal) for the first item", async () => {
    await handleCaptureStart(
      { captureId: "cap1", shopId: "123", itemId: "456", affiliateUrl: "https://s.shopee.com.my/abc" },
      makeSender(1),
      vi.fn()
    );

    expect(chromeMock.windows.create).toHaveBeenCalledTimes(1);
    expect(chromeMock.windows.create).toHaveBeenCalledWith({
      url: "https://s.shopee.com.my/abc",
      focused: false,
      type: "normal",
    });
  });

  it("B: restores focus to the admin's own window right after creating the worker window", async () => {
    chromeMock.tabs.get.mockResolvedValueOnce({ id: 1, windowId: 42 });

    await handleCaptureStart(
      { captureId: "cap1", shopId: "123", itemId: "456", affiliateUrl: "https://s.shopee.com.my/abc" },
      makeSender(1),
      vi.fn()
    );

    expect(chromeMock.windows.update).toHaveBeenCalledWith(42, { focused: true });
  });

  it("C: a second item in the same batch gets a completely FRESH tab (chrome.tabs.create) inside the SAME worker window — never chrome.tabs.update, never a second window", async () => {
    await handleCaptureStart(
      { captureId: "cap1", shopId: "123", itemId: "456", affiliateUrl: "https://s.shopee.com.my/first" },
      makeSender(1),
      vi.fn()
    );
    await handleCaptureResult({ captureId: "cap1", status: "ok", facts: {} }, makeSender(555), vi.fn());

    await handleCaptureStart(
      { captureId: "cap2", shopId: "789", itemId: "012", affiliateUrl: "https://s.shopee.com.my/second" },
      makeSender(1),
      vi.fn()
    );

    expect(chromeMock.windows.create).toHaveBeenCalledTimes(1);
    expect(chromeMock.tabs.update).not.toHaveBeenCalled();
    expect(chromeMock.tabs.create).toHaveBeenCalledWith({ windowId: 5001, url: "https://s.shopee.com.my/second", active: true });
    // A genuinely NEW tab id — never the first item's tab id 555.
    expect(sessionStorage.cheapskitShopeeCaptures.cap2.shopeeTabId).toBe(556);
    expect(sessionStorage.cheapskitShopeeCaptures.cap2.shopeeTabId).not.toBe(555);
  });

  it("closes the PREVIOUS item's tab only AFTER the next item's fresh tab is created — never leaving the worker window with zero tabs", async () => {
    await handleCaptureStart(
      { captureId: "cap1", shopId: "123", itemId: "456", affiliateUrl: "https://s.shopee.com.my/first" },
      makeSender(1),
      vi.fn()
    );
    await handleCaptureResult({ captureId: "cap1", status: "ok", facts: {} }, makeSender(555), vi.fn());

    expect(chromeMock.tabs.remove).not.toHaveBeenCalled();

    await handleCaptureStart(
      { captureId: "cap2", shopId: "789", itemId: "012", affiliateUrl: "https://s.shopee.com.my/second" },
      makeSender(1),
      vi.fn()
    );

    const createOrder = chromeMock.tabs.create.mock.invocationCallOrder[0];
    const removeOrder = chromeMock.tabs.remove.mock.invocationCallOrder[0];

    expect(createOrder).toBeLessThan(removeOrder);
    expect(chromeMock.tabs.remove).toHaveBeenCalledWith(555);
  });

  it("3 items in one batch produce 3 completely distinct tabIds, all inside the ONE worker window", async () => {
    await handleCaptureStart({ captureId: "cap1", shopId: "1", itemId: "1", affiliateUrl: "https://s.shopee.com.my/a" }, makeSender(1), vi.fn());
    await handleCaptureResult({ captureId: "cap1", status: "ok", facts: {} }, makeSender(555), vi.fn());

    await handleCaptureStart({ captureId: "cap2", shopId: "2", itemId: "2", affiliateUrl: "https://s.shopee.com.my/b" }, makeSender(1), vi.fn());
    await handleCaptureResult({ captureId: "cap2", status: "ok", facts: {} }, makeSender(556), vi.fn());

    await handleCaptureStart({ captureId: "cap3", shopId: "3", itemId: "3", affiliateUrl: "https://s.shopee.com.my/c" }, makeSender(1), vi.fn());

    const tabIds = [
      sessionStorage.cheapskitShopeeCaptures.cap3.shopeeTabId,
      556,
      555,
    ];

    expect(new Set(tabIds).size).toBe(3);
    expect(chromeMock.windows.create).toHaveBeenCalledTimes(1);
    expect(chromeMock.tabs.create).toHaveBeenCalledTimes(2);
  });

  it("task section 9 (2nd regression test): item 2 times out on a fresh tab, then an automatic retry gets ANOTHER brand-new tab for the SAME affiliate URL — never reuses the timed-out tab", async () => {
    await handleCaptureStart({ captureId: "cap1", shopId: "1", itemId: "1", affiliateUrl: "https://s.shopee.com.my/a" }, makeSender(1), vi.fn());
    await handleCaptureResult({ captureId: "cap1", status: "ok", facts: {} }, makeSender(555), vi.fn());

    // Item 2, first attempt: gets tab B (556), then times out (admin's
    // RESULT_TIMEOUT_MS backstop fires -> CAPTURE_ABORT).
    await handleCaptureStart({ captureId: "cap2-attempt1", shopId: "2", itemId: "2", affiliateUrl: "https://s.shopee.com.my/b" }, makeSender(1), vi.fn());
    expect(sessionStorage.cheapskitShopeeCaptures["cap2-attempt1"].shopeeTabId).toBe(556);

    await handleCaptureAbort({ captureId: "cap2-attempt1" }, makeSender(1), vi.fn());

    // Automatic retry (task section 5/7): a brand-new captureId, same
    // affiliate URL — must get a THIRD, brand-new tab (never tab B again).
    await handleCaptureStart({ captureId: "cap2-attempt2", shopId: "2", itemId: "2", affiliateUrl: "https://s.shopee.com.my/b" }, makeSender(1), vi.fn());

    const retryTabId = sessionStorage.cheapskitShopeeCaptures["cap2-attempt2"].shopeeTabId;

    expect(retryTabId).toBe(557);
    expect(retryTabId).not.toBe(556);
    expect(chromeMock.windows.create).toHaveBeenCalledTimes(1);
    // Tab B (556) is closed once the retry's fresh tab exists.
    expect(chromeMock.tabs.remove).toHaveBeenCalledWith(556);

    await handleCaptureResult({ captureId: "cap2-attempt2", status: "ok", facts: {} }, makeSender(557), vi.fn());

    expect(sessionStorage.cheapskitShopeeCaptures).not.toHaveProperty("cap2-attempt2");
  });

  it("D: if the worker window was closed externally, the next item creates a FRESH worker window rather than reusing the stale one", async () => {
    await handleCaptureStart(
      { captureId: "cap1", shopId: "123", itemId: "456", affiliateUrl: "https://s.shopee.com.my/first" },
      makeSender(1),
      vi.fn()
    );
    await handleCaptureResult({ captureId: "cap1", status: "ok", facts: {} }, makeSender(555), vi.fn());

    // The stored worker window (id 5001) no longer exists.
    chromeMock.windows.get.mockRejectedValueOnce(new Error("No window with id: 5001"));
    chromeMock.windows.create.mockResolvedValueOnce({ id: 6002, tabs: [{ id: 666 }] });

    await handleCaptureStart(
      { captureId: "cap2", shopId: "789", itemId: "012", affiliateUrl: "https://s.shopee.com.my/second" },
      makeSender(1),
      vi.fn()
    );

    expect(chromeMock.windows.create).toHaveBeenCalledTimes(2);
    expect(sessionStorage.cheapskitShopeeCaptures.cap2.shopeeTabId).toBe(666);
  });
});

describe("handleCaptureQuery", () => {
  it("C: an intermediate redirect hop (a second query for the same tab) does not destroy the capture session — createdAt stays identical across queries", async () => {
    chromeMock.windows.create.mockResolvedValueOnce({ id: 5001, tabs: [{ id: 777 }] });

    await handleCaptureStart({ captureId: "cap1", shopId: "123", itemId: "456", affiliateUrl: "https://s.shopee.com.my/abc" }, makeSender(1), vi.fn());

    const firstResponse = vi.fn();
    await handleCaptureQuery({}, makeSender(777), firstResponse);

    const secondResponse = vi.fn();
    await handleCaptureQuery({}, makeSender(777), secondResponse);

    expect(firstResponse).toHaveBeenCalledWith(expect.objectContaining({ active: true, captureId: "cap1" }));
    expect(secondResponse).toHaveBeenCalledWith(expect.objectContaining({ active: true, captureId: "cap1" }));

    const [firstCall] = firstResponse.mock.calls;
    const [secondCall] = secondResponse.mock.calls;

    expect(firstCall[0].createdAt).toBe(secondCall[0].createdAt);
  });

  it("reports inactive for a tab with no associated session", async () => {
    const sendResponse = vi.fn();

    await handleCaptureQuery({}, makeSender(12345), sendResponse);

    expect(sendResponse).toHaveBeenCalledWith({ active: false });
  });
});

describe("handleCaptureResult", () => {
  async function startSession(captureId, shopeeTabId, adminTabId) {
    chromeMock.windows.create.mockResolvedValueOnce({ id: 5001, tabs: [{ id: shopeeTabId }] });
    await handleCaptureStart({ captureId, shopId: "123", itemId: "456", affiliateUrl: "https://s.shopee.com.my/abc" }, makeSender(adminTabId), vi.fn());
  }

  it("F: a successful capture result is forwarded to the original admin tab", async () => {
    await startSession("cap1", 777, 1);

    await handleCaptureResult({ captureId: "cap1", status: "ok", facts: { title: "Product" } }, makeSender(777), vi.fn());

    expect(chromeMock.tabs.sendMessage).toHaveBeenCalledWith(1, {
      type: "CAPTURE_RESULT",
      captureId: "cap1",
      status: "ok",
      facts: { title: "Product" },
    });
  });

  it("G: a timeout result is forwarded to the original admin tab as CAPTURE_TIMEOUT", async () => {
    await startSession("cap1", 777, 1);

    await handleCaptureResult({ captureId: "cap1", status: "CAPTURE_TIMEOUT" }, makeSender(777), vi.fn());

    expect(chromeMock.tabs.sendMessage).toHaveBeenCalledWith(1, {
      type: "CAPTURE_RESULT",
      captureId: "cap1",
      status: "CAPTURE_TIMEOUT",
      facts: undefined,
    });
  });

  it("H: a second result for the same captureId (e.g. a stray reload) never produces a duplicate delivery", async () => {
    await startSession("cap1", 777, 1);

    await handleCaptureResult({ captureId: "cap1", status: "ok", facts: { title: "Product" } }, makeSender(777), vi.fn());
    const secondResponse = vi.fn();
    await handleCaptureResult({ captureId: "cap1", status: "ok", facts: { title: "Product" } }, makeSender(777), secondResponse);

    expect(chromeMock.tabs.sendMessage).toHaveBeenCalledTimes(1);
    expect(secondResponse).toHaveBeenCalledWith(expect.objectContaining({ ok: false }));
  });

  it("removes the session from storage once delivered", async () => {
    await startSession("cap1", 777, 1);

    await handleCaptureResult({ captureId: "cap1", status: "ok", facts: {} }, makeSender(777), vi.fn());

    expect(sessionStorage.cheapskitShopeeCaptures).not.toHaveProperty("cap1");
  });

  it("E: does NOT close the worker window/tab after a successful result — it's reused by the next queue item", async () => {
    await startSession("cap1", 777, 1);

    await handleCaptureResult({ captureId: "cap1", status: "ok", facts: {} }, makeSender(777), vi.fn());

    expect(chromeMock.tabs.remove).not.toHaveBeenCalled();
    expect(chromeMock.windows.remove).not.toHaveBeenCalled();
  });

  it("F: does NOT close the worker window/tab after a rejection/failure result either — task 'one failed item should not close the worker window'", async () => {
    await startSession("cap1", 777, 1);

    await handleCaptureResult({ captureId: "cap1", status: "CAPTURE_UNSUPPORTED_PAGE" }, makeSender(777), vi.fn());

    expect(chromeMock.tabs.remove).not.toHaveBeenCalled();
    expect(chromeMock.windows.remove).not.toHaveBeenCalled();
  });
});

describe("cross-item worker-tab race fix — strict session boundaries (task section 2/3/10)", () => {
  it("A: item 1's session is fully retired (removed from storage) before item 2's CAPTURE_START is even processed", async () => {
    // Item 1: start, then terminal result — session removed synchronously
    // within handleCaptureResult, before the queue's own controller could
    // ever call CAPTURE_START for item 2 (a later, separate async chain).
    chromeMock.windows.create.mockResolvedValueOnce({ id: 5001, tabs: [{ id: 777 }] });
    await handleCaptureStart({ captureId: "cap1", shopId: "1", itemId: "1", affiliateUrl: "https://s.shopee.com.my/a", queueItemId: "queue-1" }, makeSender(1), vi.fn());
    await handleCaptureResult({ captureId: "cap1", status: "ok", facts: {} }, makeSender(777), vi.fn());

    expect(sessionStorage.cheapskitShopeeCaptures).not.toHaveProperty("cap1");

    // Item 2 starts — a brand new captureId, reusing the same worker tab.
    await handleCaptureStart({ captureId: "cap2", shopId: "2", itemId: "2", affiliateUrl: "https://s.shopee.com.my/b", queueItemId: "queue-2" }, makeSender(1), vi.fn());

    expect(sessionStorage.cheapskitShopeeCaptures).toHaveProperty("cap2");
    expect(sessionStorage.cheapskitShopeeCaptures).not.toHaveProperty("cap1");
  });

  it("B: a stale CAPTURE_RESULT for item 1's already-retired captureId, arriving AFTER item 2's session exists, is ignored and never affects item 2", async () => {
    chromeMock.windows.create.mockResolvedValueOnce({ id: 5001, tabs: [{ id: 777 }] });
    await handleCaptureStart({ captureId: "cap1", shopId: "1", itemId: "1", affiliateUrl: "https://s.shopee.com.my/a", queueItemId: "queue-1" }, makeSender(1), vi.fn());
    await handleCaptureResult({ captureId: "cap1", status: "ok", facts: {} }, makeSender(777), vi.fn());

    await handleCaptureStart({ captureId: "cap2", shopId: "2", itemId: "2", affiliateUrl: "https://s.shopee.com.my/b", queueItemId: "queue-2" }, makeSender(1), vi.fn());

    chromeMock.tabs.sendMessage.mockClear();

    // A late, stray CAPTURE_RESULT for item 1's captureId arrives (e.g. a
    // straggling content-script instance) — must be a safe no-op.
    const staleResponse = vi.fn();

    await handleCaptureResult({ captureId: "cap1", status: "ok", facts: { title: "Wrong stale product" } }, makeSender(777), staleResponse);

    expect(staleResponse).toHaveBeenCalledWith(expect.objectContaining({ ok: false }));
    // Item 2's session is completely untouched.
    expect(sessionStorage.cheapskitShopeeCaptures).toHaveProperty("cap2");
    // Nothing was delivered to the admin tab for the stale result.
    expect(chromeMock.tabs.sendMessage).not.toHaveBeenCalled();
  });

  it("logs a STALE_RESULT_IGNORED transition line for a late/orphaned result, never a SESSION_RETIRED one", async () => {
    const logSpy = vi.spyOn(console, "log");

    await handleCaptureResult({ captureId: "never-existed", status: "ok", facts: {} }, makeSender(777), vi.fn());

    const transitionLines = logSpy.mock.calls.filter((call) => call[0] === "[shopee-worker-transition]").map((call) => call[1]);

    expect(transitionLines.some((line) => line.includes("stage=STALE_RESULT_IGNORED"))).toBe(true);
    logSpy.mockRestore();
  });

  it("logs SESSION_RETIRED (not STALE_RESULT_IGNORED) for a genuine, still-active session being cleaned up", async () => {
    const logSpy = vi.spyOn(console, "log");

    await handleCaptureStart({ captureId: "cap1", shopId: "1", itemId: "1", affiliateUrl: "https://s.shopee.com.my/a", queueItemId: "queue-1" }, makeSender(1), vi.fn());
    logSpy.mockClear();

    await handleCaptureResult({ captureId: "cap1", status: "ok", facts: {} }, makeSender(555), vi.fn());

    const transitionLines = logSpy.mock.calls.filter((call) => call[0] === "[shopee-worker-transition]").map((call) => call[1]);

    expect(transitionLines.some((line) => line.includes("stage=SESSION_RETIRED"))).toBe(true);
    logSpy.mockRestore();
  });

  it("logs NEW_SESSION_CREATED and NAVIGATION_STARTED with the queue item id when starting a capture", async () => {
    const logSpy = vi.spyOn(console, "log");

    await handleCaptureStart({ captureId: "cap1", shopId: "1", itemId: "1", affiliateUrl: "https://s.shopee.com.my/a", queueItemId: "queue-item-42" }, makeSender(1), vi.fn());

    const transitionLines = logSpy.mock.calls.filter((call) => call[0] === "[shopee-worker-transition]").map((call) => call[1]);

    expect(transitionLines.some((line) => line.includes("stage=NEW_SESSION_CREATED") && line.includes("toItem=queue-it"))).toBe(true);
    expect(transitionLines.some((line) => line.includes("stage=NAVIGATION_STARTED") && line.includes("toItem=queue-it"))).toBe(true);
    logSpy.mockRestore();
  });

  it("never logs the affiliate URL or Shopee shopId/itemId in any transition line", async () => {
    const logSpy = vi.spyOn(console, "log");

    await handleCaptureStart(
      { captureId: "cap1", shopId: "super-secret-shop", itemId: "super-secret-item", affiliateUrl: "https://s.shopee.com.my/super-secret-token", queueItemId: "queue-item-42" },
      makeSender(1),
      vi.fn()
    );

    const loggedText = logSpy.mock.calls.map((call) => call.join(" ")).join("\n");

    expect(loggedText).not.toContain("super-secret-token");
    expect(loggedText).not.toContain("super-secret-shop");
    expect(loggedText).not.toContain("super-secret-item");
    logSpy.mockRestore();
  });
});

describe("handleCaptureAbort", () => {
  async function startSession(captureId, shopeeTabId, adminTabId) {
    chromeMock.windows.create.mockResolvedValueOnce({ id: 5001, tabs: [{ id: shopeeTabId }] });
    await handleCaptureStart({ captureId, shopId: "123", itemId: "456", affiliateUrl: "https://s.shopee.com.my/abc" }, makeSender(adminTabId), vi.fn());
  }

  it("G: removes the session on a page-side timeout abort but does NOT close the worker window — the next item just navigates the same tab", async () => {
    await startSession("cap1", 777, 1);

    const sendResponse = vi.fn();
    await handleCaptureAbort({ captureId: "cap1" }, makeSender(1), sendResponse);

    expect(chromeMock.tabs.remove).not.toHaveBeenCalled();
    expect(chromeMock.windows.remove).not.toHaveBeenCalled();
    expect(sessionStorage.cheapskitShopeeCaptures).not.toHaveProperty("cap1");
    expect(sendResponse).toHaveBeenCalledWith({ ok: true });
  });

  it("is a safe no-op for an already-completed/unknown captureId", async () => {
    const sendResponse = vi.fn();

    await handleCaptureAbort({ captureId: "never-existed" }, makeSender(1), sendResponse);

    expect(chromeMock.tabs.remove).not.toHaveBeenCalled();
    expect(sendResponse).toHaveBeenCalledWith({ ok: true });
  });

  it("the runtime message listener routes CAPTURE_ABORT to handleCaptureAbort", async () => {
    await startSession("cap1", 777, 1);

    const [[listener]] = chromeMock.runtime.onMessage.addListener.mock.calls;
    const sendResponse = vi.fn();

    const handled = listener({ type: "CAPTURE_ABORT", captureId: "cap1" }, makeSender(1), sendResponse);

    expect(handled).toBe(true);
  });
});

describe("handleCaptureQueueComplete — worker window cleanup (task Issue 1)", () => {
  it("H: closes the worker window and clears worker state once the whole batch is done", async () => {
    await handleCaptureStart(
      { captureId: "cap1", shopId: "123", itemId: "456", affiliateUrl: "https://s.shopee.com.my/abc" },
      makeSender(1),
      vi.fn()
    );

    const sendResponse = vi.fn();

    await handleCaptureQueueComplete({}, makeSender(1), sendResponse);

    expect(chromeMock.windows.remove).toHaveBeenCalledWith(5001);
    expect(sessionStorage.cheapskitShopeeWorker).toBeNull();
    expect(sendResponse).toHaveBeenCalledWith({ ok: true });
  });

  it("I: is a safe no-op when no worker window exists", async () => {
    const sendResponse = vi.fn();

    await handleCaptureQueueComplete({}, makeSender(1), sendResponse);

    expect(chromeMock.windows.remove).not.toHaveBeenCalled();
    expect(sendResponse).toHaveBeenCalledWith({ ok: true });
  });

  it("the runtime message listener routes CAPTURE_QUEUE_COMPLETE to handleCaptureQueueComplete", () => {
    const [[listener]] = chromeMock.runtime.onMessage.addListener.mock.calls;
    const sendResponse = vi.fn();

    const handled = listener({ type: "CAPTURE_QUEUE_COMPLETE" }, makeSender(1), sendResponse);

    expect(handled).toBe(true);
  });
});

describe("defensive worker-window cleanup listeners (task Issue 1)", () => {
  it("J: closes the worker window when the admin tab that owns it is closed", async () => {
    await handleCaptureStart(
      { captureId: "cap1", shopId: "123", itemId: "456", affiliateUrl: "https://s.shopee.com.my/abc" },
      makeSender(1),
      vi.fn()
    );

    const [[onTabRemoved]] = chromeMock.tabs.onRemoved.addListener.mock.calls;

    await onTabRemoved(1);

    expect(chromeMock.windows.remove).toHaveBeenCalledWith(5001);
    expect(sessionStorage.cheapskitShopeeWorker).toBeNull();
  });

  it("closing an unrelated tab never touches the worker window", async () => {
    await handleCaptureStart(
      { captureId: "cap1", shopId: "123", itemId: "456", affiliateUrl: "https://s.shopee.com.my/abc" },
      makeSender(1),
      vi.fn()
    );

    const [[onTabRemoved]] = chromeMock.tabs.onRemoved.addListener.mock.calls;

    await onTabRemoved(999999);

    expect(chromeMock.windows.remove).not.toHaveBeenCalled();
  });

  it("K: clears stale worker state when the worker window itself is closed externally (e.g. manually by the admin)", async () => {
    await handleCaptureStart(
      { captureId: "cap1", shopId: "123", itemId: "456", affiliateUrl: "https://s.shopee.com.my/abc" },
      makeSender(1),
      vi.fn()
    );

    const [[onWindowRemoved]] = chromeMock.windows.onRemoved.addListener.mock.calls;

    await onWindowRemoved(5001);

    expect(sessionStorage.cheapskitShopeeWorker).toBeNull();
    // Defensive cleanup only — never re-closes an already-closed window.
    expect(chromeMock.windows.remove).not.toHaveBeenCalled();
  });
});

describe("active Shopee deal revalidation — alarm + best-effort relay (task Part B)", () => {
  it("Q: registers the recheck alarm on install", () => {
    const [[listener]] = chromeMock.runtime.onInstalled.addListener.mock.calls;

    listener();

    expect(chromeMock.alarms.create).toHaveBeenCalledWith("shopee-recheck", { periodInMinutes: 60 });
  });

  it("Q: registerRecheckAlarm creates the alarm with the documented hourly period", () => {
    registerRecheckAlarm();

    expect(chromeMock.alarms.create).toHaveBeenCalledWith("shopee-recheck", { periodInMinutes: 60 });
  });

  it("S: relays the alarm to a matching open admin tab", async () => {
    chromeMock.tabs.query.mockResolvedValueOnce([{ id: 42 }]);

    const result = await handleRecheckAlarm();

    expect(chromeMock.tabs.query).toHaveBeenCalledWith({
      url: ["https://cheapskit.com/admin/sources/shopee*", "http://localhost:3000/admin/sources/shopee*"],
    });
    expect(chromeMock.tabs.sendMessage).toHaveBeenCalledWith(42, { type: "RECHECK_ALARM", startupCatchUp: false });
    expect(result).toEqual({ relayed: true, tabCount: 1 });
  });

  it("AA: is an honest no-op with no fetch/network call when no matching admin tab is open", async () => {
    chromeMock.tabs.query.mockResolvedValueOnce([]);

    const result = await handleRecheckAlarm();

    expect(chromeMock.tabs.sendMessage).not.toHaveBeenCalled();
    expect(result).toEqual({ relayed: false });
  });

  it("the alarms.onAlarm listener only reacts to this extension's own named alarm", () => {
    const [[listener]] = chromeMock.alarms.onAlarm.addListener.mock.calls;

    listener({ name: "some-other-extensions-alarm" });

    expect(chromeMock.tabs.query).not.toHaveBeenCalled();
  });

  it("Z: onStartup re-registers the alarm and sets the startup catch-up flag", async () => {
    const [[listener]] = chromeMock.runtime.onStartup.addListener.mock.calls;

    await listener();

    expect(chromeMock.alarms.create).toHaveBeenCalledWith("shopee-recheck", { periodInMinutes: 60 });
    expect(localStorage.cheapskitShopeeStartupCatchUp).toBe(true);
  });
});

describe("cart-discount capture removed (task Part 1)", () => {
  it("L: background.js no longer exports any cart-capture message handlers", async () => {
    const backgroundModule = await import("./background.js");

    expect(backgroundModule.handleCartCaptureStart).toBeUndefined();
    expect(backgroundModule.handleCartCaptureQuery).toBeUndefined();
    expect(backgroundModule.handleCartCaptureResult).toBeUndefined();
  });

  it("L: the runtime message listener ignores CART_CAPTURE_* message types entirely", async () => {
    const [[listener]] = chromeMock.runtime.onMessage.addListener.mock.calls;
    const sendResponse = vi.fn();

    const handled = listener({ type: "CART_CAPTURE_START", captureId: "cart1" }, makeSender(1), sendResponse);

    expect(handled).toBe(false);
    expect(sendResponse).not.toHaveBeenCalled();
    expect(chromeMock.windows.create).not.toHaveBeenCalled();
  });

  it("M: a normal product capture never creates a cart-capture storage session", async () => {
    await handleCaptureStart({ captureId: "cap1", shopId: "123", itemId: "456", affiliateUrl: "https://s.shopee.com.my/abc" }, makeSender(1), vi.fn());

    expect(sessionStorage.cheapskitShopeeCartCaptures).toBeUndefined();
  });
});
