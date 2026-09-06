import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let handleCaptureStart;
let handleCaptureQuery;
let handleCaptureResult;
let chromeMock;
let sessionStorage;

async function loadBackground() {
  vi.resetModules();

  sessionStorage = {};

  chromeMock = {
    storage: {
      session: {
        get: vi.fn(async (key) => ({ [key]: sessionStorage[key] })),
        set: vi.fn(async (obj) => {
          Object.assign(sessionStorage, obj);
        }),
      },
    },
    tabs: {
      create: vi.fn(async () => ({ id: 999 })),
      sendMessage: vi.fn(async () => undefined),
      onUpdated: { addListener: vi.fn() },
    },
    runtime: { onMessage: { addListener: vi.fn() } },
  };

  vi.stubGlobal("chrome", chromeMock);

  const backgroundModule = await import("./background.js");

  ({ handleCaptureStart, handleCaptureQuery, handleCaptureResult } = backgroundModule);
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
  it("A: saves the session to storage BEFORE opening the Shopee tab", async () => {
    const sendResponse = vi.fn();

    await handleCaptureStart(
      { captureId: "cap1", shopId: "123", itemId: "456", affiliateUrl: "https://s.shopee.com.my/abc" },
      makeSender(1 /* admin tab */),
      sendResponse
    );

    const setOrder = chromeMock.storage.session.set.mock.invocationCallOrder[0];
    const createOrder = chromeMock.tabs.create.mock.invocationCallOrder[0];

    expect(setOrder).toBeLessThan(createOrder);
    expect(sendResponse).toHaveBeenCalledWith({ ok: true });
  });

  it("B: associates the resolved Shopee tab id after chrome.tabs.create() resolves", async () => {
    chromeMock.tabs.create.mockResolvedValueOnce({ id: 555 });

    await handleCaptureStart(
      { captureId: "cap1", shopId: "123", itemId: "456", affiliateUrl: "https://s.shopee.com.my/abc" },
      makeSender(1),
      vi.fn()
    );

    const stored = sessionStorage.cheapskitShopeeCaptures.cap1;

    expect(stored.shopeeTabId).toBe(555);
    expect(stored.adminTabId).toBe(1);
  });

  it("never includes the affiliate URL in the stored session", async () => {
    await handleCaptureStart(
      { captureId: "cap1", shopId: "123", itemId: "456", affiliateUrl: "https://s.shopee.com.my/super-secret-token" },
      makeSender(1),
      vi.fn()
    );

    expect(JSON.stringify(sessionStorage)).not.toContain("super-secret-token");
  });

  it("rejects a malformed message without opening a tab", async () => {
    const sendResponse = vi.fn();

    await handleCaptureStart({ captureId: "cap1" }, makeSender(1), sendResponse);

    expect(chromeMock.tabs.create).not.toHaveBeenCalled();
    expect(sendResponse).toHaveBeenCalledWith(expect.objectContaining({ ok: false }));
  });

  it("D: accepts a DISCOVER_IDENTITY_CAPTURE start (shopId/itemId both null) and opens the original affiliate URL", async () => {
    const sendResponse = vi.fn();

    await handleCaptureStart(
      { captureId: "cap1", shopId: null, itemId: null, affiliateUrl: "https://s.shopee.com.my/9zxWtA5oTZ" },
      makeSender(1),
      sendResponse
    );

    expect(chromeMock.tabs.create).toHaveBeenCalledWith({ url: "https://s.shopee.com.my/9zxWtA5oTZ" });
    expect(sendResponse).toHaveBeenCalledWith({ ok: true });
    expect(sessionStorage.cheapskitShopeeCaptures.cap1).toMatchObject({ shopId: null, itemId: null });
  });

  it("rejects a mixed-identity start — one of shopId/itemId present, the other missing", async () => {
    const sendResponse = vi.fn();

    await handleCaptureStart(
      { captureId: "cap1", shopId: "123", itemId: null, affiliateUrl: "https://s.shopee.com.my/abc" },
      makeSender(1),
      sendResponse
    );

    expect(chromeMock.tabs.create).not.toHaveBeenCalled();
    expect(sendResponse).toHaveBeenCalledWith(expect.objectContaining({ ok: false }));
  });
});

describe("handleCaptureQuery", () => {
  it("C: an intermediate redirect hop (a second query for the same tab) does not destroy the capture session — createdAt stays identical across queries", async () => {
    chromeMock.tabs.create.mockResolvedValueOnce({ id: 777 });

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
    chromeMock.tabs.create.mockResolvedValueOnce({ id: shopeeTabId });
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
    expect(chromeMock.tabs.create).not.toHaveBeenCalled();
  });

  it("M: a normal product capture never creates a cart-capture storage session", async () => {
    await handleCaptureStart({ captureId: "cap1", shopId: "123", itemId: "456", affiliateUrl: "https://s.shopee.com.my/abc" }, makeSender(1), vi.fn());

    expect(sessionStorage.cheapskitShopeeCartCaptures).toBeUndefined();
  });
});
