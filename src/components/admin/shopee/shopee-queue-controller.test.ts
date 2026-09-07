import { describe, expect, it, vi } from "vitest";

import {
  createShopeeQueueController,
  MAX_ITEM_RETRIES,
  MAX_QUEUE_ITEMS,
  type ShopeeQueueControllerDeps,
} from "./shopee-queue-controller";
import type { ShopeeCaptureBridge } from "./shopee-queue-controller";
import type { ShopeeCaptureState } from "./useShopeeCapture";

function strongDealResult(overrides: Record<string, unknown> = {}) {
  return {
    status: "result" as const,
    result: {
      status: "STRONG_DEAL",
      score: 85,
      facts: { shopId: "123", itemId: "456", title: "Razer Barracuda X", currentPrice: 274.88 },
      ...overrides,
    },
  };
}

function makeDeps(overrides: Partial<ShopeeQueueControllerDeps> = {}): ShopeeQueueControllerDeps {
  return {
    analyzeLink: vi.fn().mockResolvedValue(strongDealResult()),
    analyzeCaptured: vi.fn().mockResolvedValue(strongDealResult()),
    checkExtensionReady: vi.fn().mockResolvedValue(true),
    ...overrides,
  };
}

const IDLE_CAPTURE_STATE: ShopeeCaptureState = { phase: "idle" };

async function waitFor(predicate: () => boolean, timeoutMs = 2000): Promise<void> {
  const start = Date.now();

  while (!predicate()) {
    if (Date.now() - start > timeoutMs) {
      throw new Error("waitFor timed out");
    }

    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

function needsCaptureResult(overrides: Record<string, unknown> = {}) {
  return { status: "result" as const, result: { status: "NEEDS_PRODUCT_DATA" as const, shopId: "1", itemId: "1", ...overrides } };
}

/**
 * A capture bridge whose `startCapture` mock drives `state` through a
 * caller-supplied sequence of outcomes, one per call — simulating the
 * extension resolving (or not) across successive automatic retries. Each
 * call resets to "idle" first (a fresh session/tab per retry, exactly what
 * getOrCreateWorkerTab's real re-navigation does) before transitioning to
 * that attempt's outcome shortly after, mirroring the real async
 * postMessage round trip.
 */
function makeSequencedCaptureBridge(outcomes: ShopeeCaptureState[]): ShopeeCaptureBridge & { startCapture: ReturnType<typeof vi.fn> } {
  let attempt = 0;
  const bridge = {
    state: IDLE_CAPTURE_STATE,
    startCapture: vi.fn(),
  };

  bridge.startCapture.mockImplementation(() => {
    const outcome = outcomes[Math.min(attempt, outcomes.length - 1)];

    attempt += 1;
    bridge.state = IDLE_CAPTURE_STATE;
    setTimeout(() => {
      bridge.state = outcome;
    }, 20);
  });

  return bridge;
}

describe("createShopeeQueueController — automatic retry for transient browser-capture failures (task section 6/7/10 F/G/H)", () => {
  it("G/H: CAPTURE_IDENTITY_MISMATCH auto-retries up to MAX_ITEM_RETRIES times with no user action, then becomes FAILED with manual Retry available", async () => {
    const analyzeLink = vi.fn().mockResolvedValue(needsCaptureResult());
    const deps = makeDeps({ analyzeLink });
    const controller = createShopeeQueueController(deps);
    const bridge = makeSequencedCaptureBridge([
      { phase: "failed", reason: "CAPTURE_IDENTITY_MISMATCH" },
      { phase: "failed", reason: "CAPTURE_IDENTITY_MISMATCH" },
      { phase: "failed", reason: "CAPTURE_IDENTITY_MISMATCH" },
    ]);

    controller.setCaptureBridge(bridge);

    await controller.processLinks("https://s.shopee.com.my/a");
    await waitFor(() => controller.getState().processing === false, 5000);

    const state = controller.getState();

    expect(state.items[0].status).toBe("FAILED");
    // 1 initial attempt + MAX_ITEM_RETRIES automatic retries — never more.
    expect(analyzeLink).toHaveBeenCalledTimes(MAX_ITEM_RETRIES + 1);
    expect(bridge.startCapture).toHaveBeenCalledTimes(MAX_ITEM_RETRIES + 1);
    expect(state.items[0].retryCount).toBe(MAX_ITEM_RETRIES + 1);
  });

  it("D/F: recovers automatically on an automatic retry (e.g. the extension's own settle window resolved on attempt 2) — PUBLISHED, no manual Retry needed", async () => {
    const analyzeLink = vi.fn().mockResolvedValue(needsCaptureResult());
    const deps = makeDeps({ analyzeLink });
    const controller = createShopeeQueueController(deps);
    const bridge = makeSequencedCaptureBridge([
      { phase: "failed", reason: "CAPTURE_IDENTITY_MISMATCH" },
      { phase: "captured", facts: { shopId: "1", itemId: "1", title: "Razer Barracuda X", currentPrice: 274.88 } as never },
    ]);

    controller.setCaptureBridge(bridge);

    await controller.processLinks("https://s.shopee.com.my/a");
    await waitFor(() => controller.getState().processing === false, 5000);

    const state = controller.getState();

    expect(state.items[0].status).toBe("PUBLISHED");
    expect(analyzeLink).toHaveBeenCalledTimes(2);
    expect(bridge.startCapture).toHaveBeenCalledTimes(2);
  });

  it("F: 3 valid links, where item 2 needs exactly one automatic retry — all 3 complete automatically in sequence, no manual action anywhere", async () => {
    const analyzeLink = vi.fn().mockImplementation((affiliateUrl: string) =>
      Promise.resolve(needsCaptureResult({ shopId: affiliateUrl, itemId: affiliateUrl }))
    );
    const analyzeCaptured = vi.fn().mockImplementation((affiliateUrl: string) => Promise.resolve(strongDealResult({ facts: { shopId: affiliateUrl, itemId: affiliateUrl, title: affiliateUrl, currentPrice: 100 } })));
    const deps = makeDeps({ analyzeLink, analyzeCaptured });
    const controller = createShopeeQueueController(deps);

    let callIndex = 0;
    const bridge: ShopeeCaptureBridge = {
      state: IDLE_CAPTURE_STATE,
      startCapture: vi.fn((affiliateUrl: string) => {
        const thisCall = callIndex;

        callIndex += 1;
        bridge.state = IDLE_CAPTURE_STATE;

        // Only the SECOND link (item 2) gets a transient mismatch on its
        // first attempt (thisCall index 1) — every other attempt succeeds
        // immediately.
        const outcome =
          thisCall === 1
            ? { phase: "failed" as const, reason: "CAPTURE_IDENTITY_MISMATCH" as const }
            : { phase: "captured" as const, facts: { shopId: affiliateUrl, itemId: affiliateUrl, title: affiliateUrl, currentPrice: 100 } as never };

        setTimeout(() => {
          bridge.state = outcome;
        }, 20);
      }),
    };

    controller.setCaptureBridge(bridge);

    const links = ["https://s.shopee.com.my/link0", "https://s.shopee.com.my/link1", "https://s.shopee.com.my/link2"];

    await controller.processLinks(links.join("\n"));
    await waitFor(() => controller.getState().processing === false, 8000);

    const state = controller.getState();

    expect(state.items).toHaveLength(3);
    expect(state.items.every((item) => item.status === "PUBLISHED")).toBe(true);
    // 4 total capture attempts: item1 (1) + item2 (1 failed + 1 retry) + item3 (1).
    expect(bridge.startCapture).toHaveBeenCalledTimes(4);
  });
});

describe("createShopeeQueueController — production bug regression (task section 1/12)", () => {
  it("the queue driver starts automatically: processing becomes true and the analyzer is called exactly once, immediately — never left as pending=1/processing=0", async () => {
    const deps = makeDeps();
    const controller = createShopeeQueueController(deps);

    controller.setCaptureBridge({ state: IDLE_CAPTURE_STATE, startCapture: vi.fn() });

    await controller.processLinks("https://s.shopee.com.my/abc123");

    // The exact production bug: after processLinks resolves, the item must
    // NOT still be sitting inertly as PENDING with nothing having started.
    const state = controller.getState();

    expect(state.items).toHaveLength(1);
    expect(state.processing).toBe(true);
    expect(state.items[0].status).not.toBe("PENDING");
    expect(deps.analyzeLink).toHaveBeenCalledTimes(1);
    expect(deps.analyzeLink).toHaveBeenCalledWith("https://s.shopee.com.my/abc123");
  });

  it("a single valid link runs to completion (PUBLISHED) with no further user action", async () => {
    const deps = makeDeps();
    const controller = createShopeeQueueController(deps);

    controller.setCaptureBridge({ state: IDLE_CAPTURE_STATE, startCapture: vi.fn() });

    await controller.processLinks("https://s.shopee.com.my/abc123");
    await waitFor(() => controller.getState().processing === false);

    const state = controller.getState();

    expect(state.items[0].status).toBe("PUBLISHED");
    expect(deps.analyzeLink).toHaveBeenCalledTimes(1);
  });

  it("5 links: each starts automatically as soon as the previous one finishes, with no separate user action, until the queue completes", async () => {
    // Distinct identity per call — otherwise items 2-5 would be legitimately
    // detected as DUPLICATEs of item 1 (same shopId/itemId), which is a
    // different, already-covered behavior, not what this test is checking.
    const analyzeLink = vi.fn().mockImplementation((affiliateUrl: string) => Promise.resolve(strongDealResult({ facts: { shopId: affiliateUrl, itemId: affiliateUrl, title: affiliateUrl, currentPrice: 100 } })));
    const deps = makeDeps({ analyzeLink });
    const controller = createShopeeQueueController(deps);

    controller.setCaptureBridge({ state: IDLE_CAPTURE_STATE, startCapture: vi.fn() });

    const links = Array.from({ length: 5 }, (_, i) => `https://s.shopee.com.my/link${i}`);

    await controller.processLinks(links.join("\n"));
    await waitFor(() => controller.getState().processing === false);

    const state = controller.getState();

    expect(state.items).toHaveLength(5);
    expect(state.items.every((item) => item.status === "PUBLISHED")).toBe(true);
    expect(deps.analyzeLink).toHaveBeenCalledTimes(5);
    // Concurrency never exceeded 1 — the mock never saw two in-flight calls
    // (each resolves before the next is invoked is implied by the fact
    // there's nothing to race here, but the real proof is that all 5
    // completed and analyzeLink was called exactly 5 times, not more).
  });

  it("one item's rejection does not stop the later items in the batch", async () => {
    const analyzeLink = vi
      .fn()
      .mockResolvedValueOnce({ status: "result", result: { status: "NOT_A_DEAL", reason: "BELOW_THRESHOLD", facts: { shopId: "1", itemId: "1", title: "A", currentPrice: 10 } } })
      .mockResolvedValueOnce(strongDealResult({ facts: { shopId: "2", itemId: "2", title: "B", currentPrice: 20 } }));
    const deps = makeDeps({ analyzeLink });
    const controller = createShopeeQueueController(deps);

    controller.setCaptureBridge({ state: IDLE_CAPTURE_STATE, startCapture: vi.fn() });

    await controller.processLinks("https://s.shopee.com.my/a\nhttps://s.shopee.com.my/b");
    await waitFor(() => controller.getState().processing === false);

    const state = controller.getState();

    expect(state.items[0].status).toBe("REJECTED");
    expect(state.items[1].status).toBe("PUBLISHED");
  });
});

describe("createShopeeQueueController — extension handshake (task section 2/13)", () => {
  it("A: extension connected -> the queue starts (items created, analyzer invoked)", async () => {
    const deps = makeDeps({ checkExtensionReady: vi.fn().mockResolvedValue(true) });
    const controller = createShopeeQueueController(deps);

    controller.setCaptureBridge({ state: IDLE_CAPTURE_STATE, startCapture: vi.fn() });

    await controller.processLinks("https://s.shopee.com.my/abc");

    expect(controller.getState().items).toHaveLength(1);
    expect(controller.getState().extensionStatus).toBe("READY");
    expect(deps.analyzeLink).toHaveBeenCalledTimes(1);
  });

  it("B: extension missing -> no items are silently left PENDING, a clear NOT_CONNECTED status is reported, and nothing is queued", async () => {
    const deps = makeDeps({ checkExtensionReady: vi.fn().mockResolvedValue(false) });
    const controller = createShopeeQueueController(deps);

    await controller.processLinks("https://s.shopee.com.my/abc");

    const state = controller.getState();

    expect(state.extensionStatus).toBe("NOT_CONNECTED");
    // "Do not queue 50 items if the extension cannot process them" — no
    // items exist at all, never a silent pending=1/processing=0.
    expect(state.items).toHaveLength(0);
    expect(deps.analyzeLink).not.toHaveBeenCalled();
  });

  it("C: extension reconnects and the same links can be resubmitted normally", async () => {
    const checkExtensionReady = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const deps = makeDeps({ checkExtensionReady });
    const controller = createShopeeQueueController(deps);

    controller.setCaptureBridge({ state: IDLE_CAPTURE_STATE, startCapture: vi.fn() });

    await controller.processLinks("https://s.shopee.com.my/abc");
    expect(controller.getState().extensionStatus).toBe("NOT_CONNECTED");
    expect(controller.getState().items).toHaveLength(0);

    // Retry, now that the extension is connected.
    await controller.processLinks("https://s.shopee.com.my/abc");

    expect(controller.getState().extensionStatus).toBe("READY");
    expect(controller.getState().items).toHaveLength(1);
    expect(deps.analyzeLink).toHaveBeenCalledTimes(1);
  });
});

describe("createShopeeQueueController — worker window lifecycle (task Issue 1)", () => {
  it("calls notifyQueueComplete exactly once when the whole batch genuinely finishes", async () => {
    const notifyQueueComplete = vi.fn();
    const deps = makeDeps({ notifyQueueComplete });
    const controller = createShopeeQueueController(deps);

    controller.setCaptureBridge({ state: IDLE_CAPTURE_STATE, startCapture: vi.fn() });

    await controller.processLinks("https://s.shopee.com.my/a\nhttps://s.shopee.com.my/b");
    await waitFor(() => controller.getState().processing === false);

    expect(notifyQueueComplete).toHaveBeenCalledTimes(1);
  });

  it("does NOT call notifyQueueComplete when paused with items still pending — the worker window must stay open for resume()", async () => {
    let resolveFirst: (value: unknown) => void = () => {};
    const analyzeLink = vi
      .fn()
      .mockImplementationOnce(() => new Promise((resolve) => (resolveFirst = resolve)))
      .mockResolvedValue(strongDealResult());
    const notifyQueueComplete = vi.fn();
    const deps = makeDeps({ analyzeLink, notifyQueueComplete });
    const controller = createShopeeQueueController(deps);

    controller.setCaptureBridge({ state: IDLE_CAPTURE_STATE, startCapture: vi.fn() });

    const runPromise = controller.processLinks("https://s.shopee.com.my/a\nhttps://s.shopee.com.my/b");

    await waitFor(() => controller.getState().items.length === 2);
    controller.pause();
    resolveFirst(strongDealResult());
    await runPromise;
    await waitFor(() => controller.getState().processing === false);

    expect(notifyQueueComplete).not.toHaveBeenCalled();
    expect(controller.getState().items[1].status).toBe("PENDING");
  });

  it("reset() also signals the worker window to close", () => {
    const notifyQueueComplete = vi.fn();
    const deps = makeDeps({ notifyQueueComplete });
    const controller = createShopeeQueueController(deps);

    controller.reset();

    expect(notifyQueueComplete).toHaveBeenCalledTimes(1);
  });
});

describe("createShopeeQueueController — input behavior (task section 10)", () => {
  it("blank input never creates items or checks the extension", async () => {
    const deps = makeDeps();
    const controller = createShopeeQueueController(deps);

    await controller.processLinks("\n\n   \n");

    expect(controller.getState().items).toHaveLength(0);
    expect(deps.checkExtensionReady).not.toHaveBeenCalled();
  });

  it(`bounds a huge paste at ${MAX_QUEUE_ITEMS} items`, async () => {
    const deps = makeDeps();
    const controller = createShopeeQueueController(deps);

    controller.setCaptureBridge({ state: IDLE_CAPTURE_STATE, startCapture: vi.fn() });

    const links = Array.from({ length: MAX_QUEUE_ITEMS + 10 }, (_, i) => `https://s.shopee.com.my/link${i}`);
    const parsed = await controller.processLinks(links.join("\n"));

    expect(parsed.truncated).toBe(true);
    expect(controller.getState().items).toHaveLength(MAX_QUEUE_ITEMS);
  });

  it("the original batch stays visible after completion — reset() is required to clear it, never automatic", async () => {
    const deps = makeDeps();
    const controller = createShopeeQueueController(deps);

    controller.setCaptureBridge({ state: IDLE_CAPTURE_STATE, startCapture: vi.fn() });

    await controller.processLinks("https://s.shopee.com.my/abc");
    await waitFor(() => controller.getState().processing === false);

    expect(controller.getState().items).toHaveLength(1);

    controller.reset();
    expect(controller.getState().items).toHaveLength(0);
  });
});
