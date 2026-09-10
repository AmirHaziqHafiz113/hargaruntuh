import { describe, expect, it, vi } from "vitest";

import {
  buildImportedQueueItems,
  createShopeeQueueController,
  dedupeAndTruncateImportedRows,
  findIdentityConflict,
  MAX_ITEM_RETRIES,
  MAX_QUEUE_ITEMS,
  resolveExpectedIdentity,
  type ShopeeQueueControllerDeps,
  type ShopeeQueueSourceRow,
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
type CaptureOutcomeWithoutId = Omit<Extract<ShopeeCaptureState, { phase: "failed" }>, "captureId"> | Omit<Extract<ShopeeCaptureState, { phase: "captured" }>, "captureId">;

function makeSequencedCaptureBridge(outcomes: CaptureOutcomeWithoutId[]): ShopeeCaptureBridge & { startCapture: ReturnType<typeof vi.fn> } {
  let attempt = 0;
  const bridge = {
    state: IDLE_CAPTURE_STATE as ShopeeCaptureState,
    startCapture: vi.fn(),
  };

  bridge.startCapture.mockImplementation(() => {
    const outcome = outcomes[Math.min(attempt, outcomes.length - 1)];
    const captureId = `capture-${attempt}`;

    attempt += 1;
    bridge.state = IDLE_CAPTURE_STATE;
    setTimeout(() => {
      bridge.state = { ...outcome, captureId } as ShopeeCaptureState;
    }, 20);

    return captureId;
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
        const captureId = `capture-${thisCall}`;

        callIndex += 1;
        bridge.state = IDLE_CAPTURE_STATE;

        // Only the SECOND link (item 2) gets a transient mismatch on its
        // first attempt (thisCall index 1) — every other attempt succeeds
        // immediately.
        const outcome =
          thisCall === 1
            ? { phase: "failed" as const, captureId, reason: "CAPTURE_IDENTITY_MISMATCH" as const }
            : { phase: "captured" as const, captureId, facts: { shopId: affiliateUrl, itemId: affiliateUrl, title: affiliateUrl, currentPrice: 100 } as never };

        setTimeout(() => {
          bridge.state = outcome;
        }, 20);

        return captureId;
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

// -----------------------------------------------------------------------------
// File-import identity hardening — production bug: alternating
// CAPTURE_IDENTITY_MISMATCH specific to file-imported batches (item 1 works,
// item 2 fails, item 3 works, item 4 fails, ...). Root cause: file-imported
// rows were collapsed to bare affiliateUrl text before reaching the queue,
// discarding each row's own Product-Link-derived shopId/itemId, so capture
// verification had nothing more reliable than the server's own per-request
// affiliate-shortlink redirect resolution to check against.
// -----------------------------------------------------------------------------

describe("findIdentityConflict (task section 4)", () => {
  it("no conflict when the item carries no file-expected identity at all (paste-link mode)", () => {
    expect(findIdentityConflict({}, { shopId: "1", itemId: "2" })).toBeNull();
  });

  it("no conflict when the server resolution yielded no identity yet (BROWSER_RESOLUTION_REQUIRED)", () => {
    expect(findIdentityConflict({ expectedShopId: "1", expectedItemId: "2" }, {})).toBeNull();
  });

  it("no conflict when both sides agree", () => {
    expect(findIdentityConflict({ expectedShopId: "1", expectedItemId: "2" }, { shopId: "1", itemId: "2" })).toBeNull();
  });

  it("a genuine conflict is reported with both identities for diagnostics", () => {
    expect(findIdentityConflict({ expectedShopId: "1", expectedItemId: "2" }, { shopId: "9", itemId: "9" })).toEqual({
      expectedShopId: "1",
      expectedItemId: "2",
      resolvedShopId: "9",
      resolvedItemId: "9",
    });
  });

  it("a conflict on only ONE half (shopId differs, itemId matches) is still reported — never silently accepted", () => {
    expect(findIdentityConflict({ expectedShopId: "1", expectedItemId: "2" }, { shopId: "9", itemId: "2" })).not.toBeNull();
  });
});

describe("resolveExpectedIdentity (task section 3/5)", () => {
  it("prefers the file's complete pair over the server-resolved identity", () => {
    expect(resolveExpectedIdentity({ expectedShopId: "1", expectedItemId: "2" }, { shopId: "9", itemId: "9" })).toEqual({
      shopId: "1",
      itemId: "2",
    });
  });

  it("falls back to the server-resolved identity when the item has no file hint at all (paste-link mode, unchanged)", () => {
    expect(resolveExpectedIdentity({}, { shopId: "9", itemId: "9" })).toEqual({ shopId: "9", itemId: "9" });
  });

  it("never mixes sources — a lone file itemId with no shopId falls back entirely to the resolved identity rather than pairing itemId (file) with shopId (server)", () => {
    expect(resolveExpectedIdentity({ expectedItemId: "2" }, { shopId: "9", itemId: "9" })).toEqual({ shopId: "9", itemId: "9" });
  });

  it("falls back to null/null when neither side has anything (DISCOVER_IDENTITY_CAPTURE, unchanged)", () => {
    expect(resolveExpectedIdentity({}, {})).toEqual({ shopId: null, itemId: null });
  });
});

describe("buildImportedQueueItems / dedupeAndTruncateImportedRows (task sections 1/2/6)", () => {
  it("one queue item per row, preserving expectedShopId/expectedItemId/sourceProductUrl/importedItemName exactly", () => {
    const rows: ShopeeQueueSourceRow[] = [
      { affiliateUrl: "https://s.shopee.com.my/a", expectedShopId: "1", expectedItemId: "2", sourceProductUrl: "https://shopee.com.my/product/1/2", importedItemName: "Widget" },
    ];

    const items = buildImportedQueueItems(rows, (url) => url);

    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      affiliateUrl: "https://s.shopee.com.my/a",
      expectedShopId: "1",
      expectedItemId: "2",
      sourceProductUrl: "https://shopee.com.my/product/1/2",
      importedItemName: "Widget",
      status: "PENDING",
      retryCount: 0,
    });
  });

  it("a row with only a partial identity hint (itemId, no shopId) never sets expectedShopId/expectedItemId at all", () => {
    const rows: ShopeeQueueSourceRow[] = [{ affiliateUrl: "https://s.shopee.com.my/a", expectedItemId: "2" }];
    const items = buildImportedQueueItems(rows, (url) => url);

    expect(items[0].expectedShopId).toBeUndefined();
    expect(items[0].expectedItemId).toBeUndefined();
  });

  it("dedupes by exact affiliateUrl, first occurrence wins — never a separate parallel array to misalign", () => {
    const rows: ShopeeQueueSourceRow[] = [
      { affiliateUrl: "https://s.shopee.com.my/a", expectedShopId: "1", expectedItemId: "1" },
      { affiliateUrl: "https://s.shopee.com.my/a", expectedShopId: "999", expectedItemId: "999" },
      { affiliateUrl: "https://s.shopee.com.my/b", expectedShopId: "2", expectedItemId: "2" },
    ];

    const result = dedupeAndTruncateImportedRows(rows);

    expect(result.rows).toHaveLength(2);
    expect(result.duplicatesRemoved).toBe(1);
    expect(result.rows[0]).toMatchObject({ affiliateUrl: "https://s.shopee.com.my/a", expectedShopId: "1", expectedItemId: "1" });
    expect(result.rows[1]).toMatchObject({ affiliateUrl: "https://s.shopee.com.my/b", expectedShopId: "2", expectedItemId: "2" });
  });

  it("truncates at MAX_QUEUE_ITEMS, and the LAST kept row still carries its own correct identity (no off-by-one at the boundary)", () => {
    const rows: ShopeeQueueSourceRow[] = Array.from({ length: MAX_QUEUE_ITEMS + 5 }, (_, i) => ({
      affiliateUrl: `https://s.shopee.com.my/row-${i}`,
      expectedShopId: `shop-${i}`,
      expectedItemId: `item-${i}`,
    }));

    const result = dedupeAndTruncateImportedRows(rows);

    expect(result.truncated).toBe(true);
    expect(result.rows).toHaveLength(MAX_QUEUE_ITEMS);
    expect(result.rows[MAX_QUEUE_ITEMS - 1]).toMatchObject({
      affiliateUrl: `https://s.shopee.com.my/row-${MAX_QUEUE_ITEMS - 1}`,
      expectedShopId: `shop-${MAX_QUEUE_ITEMS - 1}`,
      expectedItemId: `item-${MAX_QUEUE_ITEMS - 1}`,
    });
    expect(result.rows.some((row) => row.affiliateUrl === `https://s.shopee.com.my/row-${MAX_QUEUE_ITEMS}`)).toBe(false);
  });
});

describe("createShopeeQueueController — file-import identity hardening end-to-end (task section 10)", () => {
  /** Server resolution finds no identity at all — forces the queue to rely entirely on each row's OWN file-provided identity for the capture session, exactly the BROWSER_RESOLUTION_REQUIRED case this bug traced back to. */
  function browserResolutionRequiredResult() {
    return { status: "result" as const, result: { status: "BROWSER_RESOLUTION_REQUIRED" as const } };
  }

  /** Echoes back whatever identity it was actually started with as the captured facts — so a misaligned expected identity would be immediately visible in the final published item, not silently swallowed. */
  function makeIdentityEchoBridge() {
    const calls: Array<{ affiliateUrl: string; shopId: string | null; itemId: string | null; queueItemId?: string }> = [];
    const bridge = {
      state: IDLE_CAPTURE_STATE as ShopeeCaptureState,
      startCapture: vi.fn((affiliateUrl: string, shopId: string | null, itemId: string | null, queueItemId?: string) => {
        calls.push({ affiliateUrl, shopId, itemId, queueItemId });
        const captureId = crypto.randomUUID();

        bridge.state = IDLE_CAPTURE_STATE;
        setTimeout(() => {
          bridge.state = {
            phase: "captured",
            captureId,
            facts: { shopId: shopId ?? "unknown", itemId: itemId ?? "unknown", title: `product-${itemId}`, currentPrice: 100 } as never,
          };
        }, 5);

        return captureId;
      }),
    };

    return { bridge, calls };
  }

  function makeEchoDeps(): ShopeeQueueControllerDeps {
    return {
      analyzeLink: vi.fn().mockResolvedValue(browserResolutionRequiredResult()),
      analyzeCaptured: vi.fn().mockImplementation((_url: string, facts: unknown) => Promise.resolve({ status: "result", result: { status: "STRONG_DEAL", score: 90, facts } })),
      checkExtensionReady: vi.fn().mockResolvedValue(true),
    };
  }

  it("7 rows (A-G): every row's expected identity stays with that exact row — no odd/even offset", async () => {
    const letters = ["A", "B", "C", "D", "E", "F", "G"];
    const rows: ShopeeQueueSourceRow[] = letters.map((letter) => ({
      affiliateUrl: `https://s.shopee.com.my/row-${letter}`,
      expectedShopId: `shop-${letter}`,
      expectedItemId: `item-${letter}`,
    }));

    const deps = makeEchoDeps();
    const controller = createShopeeQueueController(deps);
    const { bridge, calls } = makeIdentityEchoBridge();

    controller.setCaptureBridge(bridge);

    const parsed = await controller.processImportedRows(rows);
    await waitFor(() => controller.getState().processing === false, 5000);

    expect(parsed.rows).toHaveLength(7);

    for (const letter of letters) {
      const call = calls.find((c) => c.affiliateUrl === `https://s.shopee.com.my/row-${letter}`);

      expect(call?.shopId).toBe(`shop-${letter}`);
      expect(call?.itemId).toBe(`item-${letter}`);

      const item = controller.getState().items.find((candidate) => candidate.affiliateUrl === `https://s.shopee.com.my/row-${letter}`);

      expect(item?.status).toBe("PUBLISHED");
      expect(item?.shopId).toBe(`shop-${letter}`);
      expect(item?.itemId).toBe(`item-${letter}`);
    }
  });

  it("an invalid row removed from the middle of the batch never shifts the identity of the rows after it", async () => {
    // Row C was already dropped upstream (the parser's own "no Shopee link
    // found" rejection, before rows ever reach the queue) — only A, B, D,
    // E, F, G are handed to processImportedRows.
    const letters = ["A", "B", "D", "E", "F", "G"];
    const rows: ShopeeQueueSourceRow[] = letters.map((letter) => ({
      affiliateUrl: `https://s.shopee.com.my/row-${letter}`,
      expectedShopId: `shop-${letter}`,
      expectedItemId: `item-${letter}`,
    }));

    const deps = makeEchoDeps();
    const controller = createShopeeQueueController(deps);
    const { bridge, calls } = makeIdentityEchoBridge();

    controller.setCaptureBridge(bridge);
    await controller.processImportedRows(rows);
    await waitFor(() => controller.getState().processing === false, 5000);

    const dCall = calls.find((c) => c.affiliateUrl === "https://s.shopee.com.my/row-D");

    expect(dCall?.shopId).toBe("shop-D");
    expect(dCall?.itemId).toBe("item-D");
  });

  it("a duplicate row removed from the middle of the batch never shifts the identity of the rows after it", async () => {
    const rows: ShopeeQueueSourceRow[] = [
      { affiliateUrl: "https://s.shopee.com.my/row-A", expectedShopId: "shop-A", expectedItemId: "item-A" },
      { affiliateUrl: "https://s.shopee.com.my/row-B", expectedShopId: "shop-B", expectedItemId: "item-B" },
      // Exact duplicate of row B — removed by dedupeAndTruncateImportedRows.
      { affiliateUrl: "https://s.shopee.com.my/row-B", expectedShopId: "shop-B", expectedItemId: "item-B" },
      { affiliateUrl: "https://s.shopee.com.my/row-C", expectedShopId: "shop-C", expectedItemId: "item-C" },
    ];

    const deps = makeEchoDeps();
    const controller = createShopeeQueueController(deps);
    const { bridge, calls } = makeIdentityEchoBridge();

    controller.setCaptureBridge(bridge);
    const parsed = await controller.processImportedRows(rows);
    await waitFor(() => controller.getState().processing === false, 5000);

    expect(parsed.rows).toHaveLength(3);
    expect(parsed.duplicatesRemoved).toBe(1);

    const cCall = calls.find((c) => c.affiliateUrl === "https://s.shopee.com.my/row-C");

    expect(cCall?.shopId).toBe("shop-C");
    expect(cCall?.itemId).toBe("item-C");
  });

  /**
   * A capture bridge that faithfully models the real extension's own
   * identity check: it compares whatever shopId/itemId it was actually
   * STARTED with (the "expected" identity `processOneItem` decided to pass
   * — see resolveExpectedIdentity) against a FIXED "genuine" identity this
   * helper is configured with (what the affiliate link truly, physically
   * navigates to in a browser). A match succeeds with those facts; a
   * mismatch fails as CAPTURE_IDENTITY_MISMATCH — exactly capture-session.js's
   * own behaviour, unchanged by this fix.
   */
  function makeActualIdentityBridge(actualShopId: string, actualItemId: string) {
    const calls: Array<{ affiliateUrl: string; shopId: string | null; itemId: string | null }> = [];
    const bridge: ShopeeCaptureBridge = {
      state: IDLE_CAPTURE_STATE,
      startCapture: vi.fn((affiliateUrl: string, shopId: string | null, itemId: string | null) => {
        calls.push({ affiliateUrl, shopId, itemId });
        const captureId = crypto.randomUUID();

        bridge.state = IDLE_CAPTURE_STATE;

        setTimeout(() => {
          const isDiscoverIdentity = shopId === null && itemId === null;
          const matches = isDiscoverIdentity || (shopId === actualShopId && itemId === actualItemId);

          bridge.state = matches
            ? { phase: "captured", captureId, facts: { shopId: actualShopId, itemId: actualItemId, title: "p", currentPrice: 100 } as never }
            : { phase: "failed", captureId, reason: "CAPTURE_IDENTITY_MISMATCH" };
        }, 5);

        return captureId;
      }),
    };

    return { bridge, calls };
  }

  function makeQueueDeps(analyzeLink: ShopeeQueueControllerDeps["analyzeLink"]): ShopeeQueueControllerDeps {
    return {
      analyzeLink,
      analyzeCaptured: vi.fn().mockImplementation((_url: string, facts: unknown) => Promise.resolve({ status: "result", result: { status: "STRONG_DEAL", score: 90, facts } })),
      checkExtensionReady: vi.fn().mockResolvedValue(true),
    };
  }

  function needsProductDataResult(shopId: string, itemId: string) {
    return { status: "result" as const, result: { status: "NEEDS_PRODUCT_DATA" as const, shopId, itemId } };
  }

  it("A: file expected B, server resolves B, browser captures B -> success", async () => {
    const deps = makeQueueDeps(vi.fn().mockResolvedValue(needsProductDataResult("shop-B", "item-B")));
    const controller = createShopeeQueueController(deps);
    const { bridge } = makeActualIdentityBridge("shop-B", "item-B");

    controller.setCaptureBridge(bridge);
    await controller.processImportedRows([{ affiliateUrl: "https://s.shopee.com.my/row-B", expectedShopId: "shop-B", expectedItemId: "item-B" }]);
    await waitFor(() => controller.getState().processing === false, 5000);

    const item = controller.getState().items[0];

    expect(item.status).toBe("PUBLISHED");
    expect(item.shopId).toBe("shop-B");
  });

  it("B: file expected B, server resolves C (disagreement), browser captures B -> success — a server-resolution conflict is never terminal by itself", async () => {
    const analyzeLink = vi.fn().mockResolvedValue(needsProductDataResult("shop-C", "item-C"));
    const deps = makeQueueDeps(analyzeLink);
    const controller = createShopeeQueueController(deps);
    const { bridge } = makeActualIdentityBridge("shop-B", "item-B");

    controller.setCaptureBridge(bridge);
    await controller.processImportedRows([{ affiliateUrl: "https://s.shopee.com.my/row-B", expectedShopId: "shop-B", expectedItemId: "item-B" }]);
    await waitFor(() => controller.getState().processing === false, 5000);

    const item = controller.getState().items[0];

    expect(item.status).toBe("PUBLISHED");
    expect(item.shopId).toBe("shop-B");
    expect(item.itemId).toBe("item-B");
    // The capture session was verified against the FILE's identity, never
    // the conflicting server-resolved one.
    expect(bridge.startCapture).toHaveBeenCalledWith("https://s.shopee.com.my/row-B", "shop-B", "item-B", expect.any(String));
  });

  it("C: file expected B, server resolves C, browser genuinely captures C (a truly bad export row) -> fails safely, never published", async () => {
    const analyzeLink = vi.fn().mockResolvedValue(needsProductDataResult("shop-C", "item-C"));
    const deps = makeQueueDeps(analyzeLink);
    const controller = createShopeeQueueController(deps);
    // The affiliate link genuinely, physically navigates to C — no matter
    // what identity is passed in as "expected", the browser only ever
    // finds C.
    const { bridge } = makeActualIdentityBridge("shop-C", "item-C");

    controller.setCaptureBridge(bridge);
    await controller.processImportedRows([{ affiliateUrl: "https://s.shopee.com.my/row-B", expectedShopId: "shop-B", expectedItemId: "item-B" }]);
    await waitFor(() => controller.getState().processing === false, 5000);

    const item = controller.getState().items[0];

    expect(item.status).toBe("FAILED");
    expect(item.status).not.toBe("PUBLISHED");
    // Never silently published under the wrong (C) identity.
    expect(item.shopId).not.toBe("shop-C");
    // Retried automatically (transient) before finally failing — 1 initial + MAX_ITEM_RETRIES.
    expect(bridge.startCapture).toHaveBeenCalledTimes(MAX_ITEM_RETRIES + 1);
    expect(bridge.startCapture).toHaveBeenCalledWith("https://s.shopee.com.my/row-B", "shop-B", "item-B", expect.any(String));
  });

  it("D: file expected B, server resolution unavailable (BROWSER_RESOLUTION_REQUIRED), browser captures B -> success", async () => {
    const analyzeLink = vi.fn().mockResolvedValue(browserResolutionRequiredResult());
    const deps = makeQueueDeps(analyzeLink);
    const controller = createShopeeQueueController(deps);
    const { bridge } = makeActualIdentityBridge("shop-B", "item-B");

    controller.setCaptureBridge(bridge);
    await controller.processImportedRows([{ affiliateUrl: "https://s.shopee.com.my/row-B", expectedShopId: "shop-B", expectedItemId: "item-B" }]);
    await waitFor(() => controller.getState().processing === false, 5000);

    expect(controller.getState().items[0].status).toBe("PUBLISHED");
    expect(bridge.startCapture).toHaveBeenCalledWith("https://s.shopee.com.my/row-B", "shop-B", "item-B", expect.any(String));
  });

  it("E: paste item with no file identity keeps the existing server-resolution behavior unchanged (see the dedicated 'paste-link mode is completely unaffected' test below for the full assertion)", async () => {
    const analyzeLink = vi.fn().mockResolvedValue(needsProductDataResult("server-shop", "server-item"));
    const deps = makeQueueDeps(analyzeLink);
    const controller = createShopeeQueueController(deps);
    const { bridge } = makeActualIdentityBridge("server-shop", "server-item");

    controller.setCaptureBridge(bridge);
    await controller.processLinks("https://s.shopee.com.my/pasted");
    await waitFor(() => controller.getState().processing === false, 5000);

    expect(controller.getState().items[0].status).toBe("PUBLISHED");
    expect(bridge.startCapture).toHaveBeenCalledWith("https://s.shopee.com.my/pasted", "server-shop", "server-item", expect.any(String));
  });

  it("F: retry preserves the FILE's expected identity despite the server resolving the wrong identity on every single attempt, including the retry", async () => {
    const analyzeLink = vi.fn().mockResolvedValue(needsProductDataResult("shop-C", "item-C"));
    const deps = makeQueueDeps(analyzeLink);
    const controller = createShopeeQueueController(deps);

    const calls: Array<{ shopId: string | null; itemId: string | null }> = [];
    let attempt = 0;
    const bridge: ShopeeCaptureBridge = {
      state: IDLE_CAPTURE_STATE,
      startCapture: vi.fn((_affiliateUrl: string, shopId: string | null, itemId: string | null) => {
        calls.push({ shopId, itemId });
        attempt += 1;

        const thisAttempt = attempt;
        const captureId = `capture-${thisAttempt}`;

        bridge.state = IDLE_CAPTURE_STATE;
        setTimeout(() => {
          // First attempt: a transient, identity-UNRELATED failure (forces
          // a genuine retry). Second attempt (the retry): succeeds,
          // proving the retry still used the file's own identity.
          bridge.state =
            thisAttempt === 1
              ? { phase: "failed", captureId, reason: "CAPTURE_TIMEOUT" }
              : { phase: "captured", captureId, facts: { shopId: shopId ?? "unknown", itemId: itemId ?? "unknown", title: "p", currentPrice: 100 } as never };
        }, 5);

        return captureId;
      }),
    };

    controller.setCaptureBridge(bridge);
    await controller.processImportedRows([{ affiliateUrl: "https://s.shopee.com.my/row-B", expectedShopId: "shop-B", expectedItemId: "item-B" }]);
    await waitFor(() => controller.getState().processing === false, 5000);

    expect(calls).toHaveLength(2);
    expect(calls.every((c) => c.shopId === "shop-B" && c.itemId === "item-B")).toBe(true);
    expect(controller.getState().items[0].status).toBe("PUBLISHED");
    // The server kept resolving the wrong identity on every attempt,
    // including the retry — never became terminal by itself.
    expect(analyzeLink).toHaveBeenCalledTimes(2);
  });

  it("G: 7-row regression — rows 2/4/6 get deliberately WRONG server-resolved identities, but browser genuinely captures the correct file identity for every row -> all 7 succeed, no odd/even failure", async () => {
    const letters = ["A", "B", "C", "D", "E", "F", "G"];
    const wrongServerResolutionIndexes = new Set([1, 3, 5]); // rows 2, 4, 6 (0-indexed)

    const analyzeLink = vi.fn().mockImplementation((affiliateUrl: string) => {
      const index = letters.findIndex((letter) => affiliateUrl === `https://s.shopee.com.my/row-${letter}`);
      const resolved = wrongServerResolutionIndexes.has(index) ? needsProductDataResult("shop-WRONG", "item-WRONG") : needsProductDataResult(`shop-${letters[index]}`, `item-${letters[index]}`);

      return Promise.resolve(resolved);
    });
    const deps = makeQueueDeps(analyzeLink);
    const controller = createShopeeQueueController(deps);
    // Echoes back whatever identity it was actually started with — the
    // browser genuinely lands on the correct product for every row.
    const { bridge, calls } = makeIdentityEchoBridge();

    controller.setCaptureBridge(bridge);

    const rows: ShopeeQueueSourceRow[] = letters.map((letter) => ({
      affiliateUrl: `https://s.shopee.com.my/row-${letter}`,
      expectedShopId: `shop-${letter}`,
      expectedItemId: `item-${letter}`,
    }));

    await controller.processImportedRows(rows);
    await waitFor(() => controller.getState().processing === false, 8000);

    for (const letter of letters) {
      const item = controller.getState().items.find((candidate) => candidate.affiliateUrl === `https://s.shopee.com.my/row-${letter}`);

      expect(item?.status).toBe("PUBLISHED");
      expect(item?.shopId).toBe(`shop-${letter}`);
      expect(item?.itemId).toBe(`item-${letter}`);

      const call = calls.find((c) => c.affiliateUrl === `https://s.shopee.com.my/row-${letter}`);

      // Every capture was verified against the FILE's identity — never the
      // wrong server-resolved one — regardless of position in the batch.
      expect(call?.shopId).toBe(`shop-${letter}`);
      expect(call?.itemId).toBe(`item-${letter}`);
    }
  });

  it("logs SERVER_RESOLUTION_CONFLICT (never a terminal failure) when the server disagrees with the file's identity", async () => {
    const logSpy = vi.spyOn(console, "log");
    const analyzeLink = vi.fn().mockResolvedValue(needsProductDataResult("shop-WRONG", "item-WRONG"));
    const deps = makeQueueDeps(analyzeLink);
    const controller = createShopeeQueueController(deps);
    const { bridge } = makeActualIdentityBridge("shop-B", "item-B");

    controller.setCaptureBridge(bridge);
    await controller.processImportedRows([{ affiliateUrl: "https://s.shopee.com.my/row-B", expectedShopId: "shop-B", expectedItemId: "item-B" }]);
    await waitFor(() => controller.getState().processing === false, 5000);

    const lines = logSpy.mock.calls.filter((call) => call[0] === "[shopee-file-item]").map((call) => call[1]);

    expect(
      lines.some(
        (line) => line.includes("event=SERVER_RESOLUTION_CONFLICT") && line.includes("resolvedShopId=shop-WRONG") && line.includes("resolvedItemId=item-WRONG")
      )
    ).toBe(true);
    expect(controller.getState().items[0].status).toBe("PUBLISHED");

    logSpy.mockRestore();
  });

  it(`truncates a file batch of more than ${MAX_QUEUE_ITEMS} rows exactly like the existing limit, and the last kept row still gets its own correct identity`, async () => {
    const rows: ShopeeQueueSourceRow[] = Array.from({ length: MAX_QUEUE_ITEMS + 10 }, (_, i) => ({
      affiliateUrl: `https://s.shopee.com.my/row-${i}`,
      expectedShopId: `shop-${i}`,
      expectedItemId: `item-${i}`,
    }));

    const deps = makeEchoDeps();
    const controller = createShopeeQueueController(deps);
    const { bridge, calls } = makeIdentityEchoBridge();

    controller.setCaptureBridge(bridge);
    const parsed = await controller.processImportedRows(rows);
    await waitFor(() => controller.getState().processing === false, 25000);

    expect(parsed.truncated).toBe(true);
    expect(controller.getState().items).toHaveLength(MAX_QUEUE_ITEMS);

    const lastCall = calls.find((c) => c.affiliateUrl === `https://s.shopee.com.my/row-${MAX_QUEUE_ITEMS - 1}`);

    expect(lastCall?.shopId).toBe(`shop-${MAX_QUEUE_ITEMS - 1}`);
    expect(lastCall?.itemId).toBe(`item-${MAX_QUEUE_ITEMS - 1}`);
    expect(calls.some((c) => c.affiliateUrl === `https://s.shopee.com.my/row-${MAX_QUEUE_ITEMS}`)).toBe(false);
  }, 30000);

  it("retry of row 2 (task section 7): automatic retry after a transient capture failure reuses the SAME expectedShopId/expectedItemId, never another row's", async () => {
    const rows: ShopeeQueueSourceRow[] = ["A", "B", "C"].map((letter) => ({
      affiliateUrl: `https://s.shopee.com.my/row-${letter}`,
      expectedShopId: `shop-${letter}`,
      expectedItemId: `item-${letter}`,
    }));

    const deps = makeEchoDeps();
    const controller = createShopeeQueueController(deps);

    const calls: Array<{ affiliateUrl: string; shopId: string | null; itemId: string | null }> = [];
    const attemptsByUrl = new Map<string, number>();
    const bridge: ShopeeCaptureBridge = {
      state: IDLE_CAPTURE_STATE,
      startCapture: vi.fn((affiliateUrl: string, shopId: string | null, itemId: string | null) => {
        calls.push({ affiliateUrl, shopId, itemId });
        const attempt = (attemptsByUrl.get(affiliateUrl) ?? 0) + 1;

        attemptsByUrl.set(affiliateUrl, attempt);
        bridge.state = IDLE_CAPTURE_STATE;

        const captureId = `capture-${affiliateUrl}-${attempt}`;

        setTimeout(() => {
          // Row B's FIRST attempt fails transiently; every other attempt
          // (including row B's own retry) succeeds.
          bridge.state =
            affiliateUrl === "https://s.shopee.com.my/row-B" && attempt === 1
              ? { phase: "failed", captureId, reason: "CAPTURE_IDENTITY_MISMATCH" }
              : { phase: "captured", captureId, facts: { shopId: shopId ?? "unknown", itemId: itemId ?? "unknown", title: "p", currentPrice: 100 } as never };
        }, 5);

        return captureId;
      }),
    };

    controller.setCaptureBridge(bridge);
    await controller.processImportedRows(rows);
    await waitFor(() => controller.getState().processing === false, 8000);

    const rowBCalls = calls.filter((c) => c.affiliateUrl === "https://s.shopee.com.my/row-B");

    expect(rowBCalls).toHaveLength(2);
    expect(rowBCalls.every((c) => c.shopId === "shop-B" && c.itemId === "item-B")).toBe(true);

    const rowBItem = controller.getState().items.find((item) => item.affiliateUrl === "https://s.shopee.com.my/row-B");

    expect(rowBItem?.status).toBe("PUBLISHED");
    expect(rowBItem?.shopId).toBe("shop-B");
    expect(rowBItem?.itemId).toBe("item-B");

    // Rows A and C were never affected by B's retry.
    const rowAItem = controller.getState().items.find((item) => item.affiliateUrl === "https://s.shopee.com.my/row-A");
    const rowCItem = controller.getState().items.find((item) => item.affiliateUrl === "https://s.shopee.com.my/row-C");

    expect(rowAItem?.shopId).toBe("shop-A");
    expect(rowCItem?.shopId).toBe("shop-C");
  });

  it("retry of row 4 in a larger batch: the retried row's identity is unaffected by every other row's own processing", async () => {
    const letters = ["A", "B", "C", "D", "E", "F"];
    const rows: ShopeeQueueSourceRow[] = letters.map((letter) => ({
      affiliateUrl: `https://s.shopee.com.my/row-${letter}`,
      expectedShopId: `shop-${letter}`,
      expectedItemId: `item-${letter}`,
    }));

    const deps = makeEchoDeps();
    const controller = createShopeeQueueController(deps);

    const calls: Array<{ affiliateUrl: string; shopId: string | null; itemId: string | null }> = [];
    const attemptsByUrl = new Map<string, number>();
    const bridge: ShopeeCaptureBridge = {
      state: IDLE_CAPTURE_STATE,
      startCapture: vi.fn((affiliateUrl: string, shopId: string | null, itemId: string | null) => {
        calls.push({ affiliateUrl, shopId, itemId });
        const attempt = (attemptsByUrl.get(affiliateUrl) ?? 0) + 1;

        attemptsByUrl.set(affiliateUrl, attempt);
        bridge.state = IDLE_CAPTURE_STATE;

        const captureId = `capture-${affiliateUrl}-${attempt}`;

        setTimeout(() => {
          bridge.state =
            affiliateUrl === "https://s.shopee.com.my/row-D" && attempt === 1
              ? { phase: "failed", captureId, reason: "CAPTURE_IDENTITY_MISMATCH" }
              : { phase: "captured", captureId, facts: { shopId: shopId ?? "unknown", itemId: itemId ?? "unknown", title: "p", currentPrice: 100 } as never };
        }, 5);

        return captureId;
      }),
    };

    controller.setCaptureBridge(bridge);
    await controller.processImportedRows(rows);
    await waitFor(() => controller.getState().processing === false, 8000);

    const rowDCalls = calls.filter((c) => c.affiliateUrl === "https://s.shopee.com.my/row-D");

    expect(rowDCalls).toHaveLength(2);
    expect(rowDCalls.every((c) => c.shopId === "shop-D" && c.itemId === "item-D")).toBe(true);

    for (const letter of letters) {
      const item = controller.getState().items.find((candidate) => candidate.affiliateUrl === `https://s.shopee.com.my/row-${letter}`);

      expect(item?.status).toBe("PUBLISHED");
      expect(item?.shopId).toBe(`shop-${letter}`);
      expect(item?.itemId).toBe(`item-${letter}`);
    }
  });

  it("paste-link mode is completely unaffected: items from processLinks never carry expectedShopId/expectedItemId, and capture uses the server-resolved identity exactly as before", async () => {
    const analyzeLink = vi.fn().mockResolvedValue({ status: "result", result: { status: "NEEDS_PRODUCT_DATA", shopId: "server-shop", itemId: "server-item" } });
    const deps: ShopeeQueueControllerDeps = {
      analyzeLink,
      analyzeCaptured: vi.fn().mockResolvedValue(strongDealResult({ facts: { shopId: "server-shop", itemId: "server-item", title: "p", currentPrice: 100 } })),
      checkExtensionReady: vi.fn().mockResolvedValue(true),
    };
    const controller = createShopeeQueueController(deps);
    const { bridge, calls } = makeIdentityEchoBridge();

    controller.setCaptureBridge(bridge);
    await controller.processLinks("https://s.shopee.com.my/pasted");
    await waitFor(() => controller.getState().processing === false, 5000);

    expect(controller.getState().items[0].expectedShopId).toBeUndefined();
    expect(controller.getState().items[0].expectedItemId).toBeUndefined();
    expect(calls[0]).toMatchObject({ shopId: "server-shop", itemId: "server-item" });
    expect(controller.getState().items[0].status).toBe("PUBLISHED");
  });
});

// -----------------------------------------------------------------------------
// Removing affiliate shortlinks from the browser-capture path — production
// still showed the exact alternating CAPTURE_IDENTITY_MISMATCH pattern even
// after prior session/tab/identity-authority fixes, because the browser was
// still navigating the Offer Link (a shortlink requiring its own redirect
// resolution) for file-imported items. When a file row already has a direct
// Product Link, Chrome must navigate THAT instead — no shortlink, no
// server-side redirect resolution, no ambiguity to disagree with anything.
// -----------------------------------------------------------------------------

describe("createShopeeQueueController — file-import capture navigates the Product Link directly (task section 10)", () => {
  function makeCaptureRecorder() {
    const calls: Array<{ navigationUrl: string; shopId: string | null; itemId: string | null; queueItemId?: string }> = [];
    const bridge: ShopeeCaptureBridge = {
      state: IDLE_CAPTURE_STATE,
      startCapture: vi.fn((navigationUrl: string, shopId: string | null, itemId: string | null, queueItemId?: string) => {
        calls.push({ navigationUrl, shopId, itemId, queueItemId });
        const captureId = crypto.randomUUID();

        bridge.state = IDLE_CAPTURE_STATE;
        setTimeout(() => {
          bridge.state = {
            phase: "captured",
            captureId,
            facts: { shopId: shopId ?? "unknown", itemId: itemId ?? "unknown", title: `product-${itemId}`, currentPrice: 100 } as never,
          };
        }, 5);

        return captureId;
      }),
    };

    return { bridge, calls };
  }

  function rowFor(letter: string): ShopeeQueueSourceRow {
    return {
      affiliateUrl: `https://s.shopee.com.my/offer-${letter}`,
      sourceProductUrl: `https://shopee.com.my/product/shop-${letter}/item-${letter}`,
      expectedShopId: `shop-${letter}`,
      expectedItemId: `item-${letter}`,
    };
  }

  function makeCapturedAnalyzeDeps(analyzeLink: ShopeeQueueControllerDeps["analyzeLink"]): { deps: ShopeeQueueControllerDeps; analyzeCaptured: ReturnType<typeof vi.fn> } {
    const analyzeCaptured = vi.fn().mockImplementation((_affiliateUrl: string, facts: unknown, _trustedIdentity?: unknown) =>
      Promise.resolve({ status: "result", result: { status: "STRONG_DEAL", score: 90, facts } })
    );

    return { deps: { analyzeLink, analyzeCaptured, checkExtensionReady: vi.fn().mockResolvedValue(true) }, analyzeCaptured };
  }

  it("A-G: 7 rows, unique Product Link + Offer Link each — capture navigates the Product Link, expected identity comes from it, Offer Link is preserved for storage/CTA only, no server-resolved shortlink identity participates", async () => {
    const letters = ["A", "B", "C", "D", "E", "F", "G"];
    // Configured to simulate a WRONG or entirely UNAVAILABLE server
    // shortlink resolution for rows 2/4/6 (and everything else) — must
    // never actually be consulted for a trusted file-import row at all.
    const analyzeLink = vi.fn().mockImplementation((url: string) => {
      const isWrongRow = url === "https://s.shopee.com.my/offer-B" || url === "https://s.shopee.com.my/offer-D" || url === "https://s.shopee.com.my/offer-F";

      return Promise.resolve(
        isWrongRow
          ? { status: "result", result: { status: "NEEDS_PRODUCT_DATA", shopId: "wrong-shop", itemId: "wrong-item" } }
          : { status: "result", result: { status: "BROWSER_RESOLUTION_REQUIRED" } }
      );
    });
    const { deps, analyzeCaptured } = makeCapturedAnalyzeDeps(analyzeLink);
    const controller = createShopeeQueueController(deps);
    const { bridge, calls } = makeCaptureRecorder();

    controller.setCaptureBridge(bridge);

    const rows = letters.map((letter) => rowFor(letter));

    await controller.processImportedRows(rows);
    await waitFor(() => controller.getState().processing === false, 8000);

    // The server shortlink resolver was never even called — zero network
    // cost, and nothing for it to disagree with (task section 5/9).
    expect(analyzeLink).not.toHaveBeenCalled();

    for (const letter of letters) {
      const productLink = `https://shopee.com.my/product/shop-${letter}/item-${letter}`;
      const offerLink = `https://s.shopee.com.my/offer-${letter}`;

      const captureCall = calls.find((c) => c.navigationUrl === productLink);

      expect(captureCall).toBeDefined();
      expect(captureCall?.shopId).toBe(`shop-${letter}`);
      expect(captureCall?.itemId).toBe(`item-${letter}`);
      // The Offer Link was never used as the navigation URL for this item.
      expect(calls.some((c) => c.navigationUrl === offerLink)).toBe(false);

      const item = controller.getState().items.find((candidate) => candidate.affiliateUrl === offerLink);

      expect(item?.status).toBe("PUBLISHED");
      expect(item?.affiliateUrl).toBe(offerLink);

      // The Offer Link (never the Product Link) is what's handed on for
      // storage/CTA, together with the Product-Link-derived trusted identity.
      const storageCall = analyzeCaptured.mock.calls.find((args) => args[0] === offerLink);

      expect(storageCall).toBeDefined();
      expect(storageCall?.[0]).not.toBe(productLink);
      expect(storageCall?.[2]).toEqual({ shopId: `shop-${letter}`, itemId: `item-${letter}` });
    }
  });

  it("retry of row 2 (with a Product Link) reuses the SAME Product Link for capture and the same expected identity — only captureId/tabId are new", async () => {
    const rows = ["A", "B", "C"].map((letter) => rowFor(letter));
    const { deps } = makeCapturedAnalyzeDeps(vi.fn());
    const controller = createShopeeQueueController(deps);

    const calls: Array<{ navigationUrl: string; shopId: string | null; itemId: string | null }> = [];
    const attemptsByUrl = new Map<string, number>();
    const bridge: ShopeeCaptureBridge = {
      state: IDLE_CAPTURE_STATE,
      startCapture: vi.fn((navigationUrl: string, shopId: string | null, itemId: string | null) => {
        calls.push({ navigationUrl, shopId, itemId });
        const attempt = (attemptsByUrl.get(navigationUrl) ?? 0) + 1;

        attemptsByUrl.set(navigationUrl, attempt);
        bridge.state = IDLE_CAPTURE_STATE;

        const captureId = `capture-${navigationUrl}-${attempt}`;

        setTimeout(() => {
          bridge.state =
            navigationUrl === "https://shopee.com.my/product/shop-B/item-B" && attempt === 1
              ? { phase: "failed", captureId, reason: "CAPTURE_IDENTITY_MISMATCH" }
              : { phase: "captured", captureId, facts: { shopId: shopId ?? "unknown", itemId: itemId ?? "unknown", title: "p", currentPrice: 100 } as never };
        }, 5);

        return captureId;
      }),
    };

    controller.setCaptureBridge(bridge);
    await controller.processImportedRows(rows);
    await waitFor(() => controller.getState().processing === false, 8000);

    const rowBCalls = calls.filter((c) => c.navigationUrl === "https://shopee.com.my/product/shop-B/item-B");

    expect(rowBCalls).toHaveLength(2);
    expect(rowBCalls.every((c) => c.shopId === "shop-B" && c.itemId === "item-B")).toBe(true);
    // Never once navigated to the Offer Link, on the original attempt or the retry.
    expect(calls.some((c) => c.navigationUrl === "https://s.shopee.com.my/offer-B")).toBe(false);

    const rowBItem = controller.getState().items.find((item) => item.affiliateUrl === "https://s.shopee.com.my/offer-B");

    expect(rowBItem?.status).toBe("PUBLISHED");
  });

  it("retry of row 4 in a larger batch reuses the SAME Product Link, unaffected by every other row's own processing", async () => {
    const letters = ["A", "B", "C", "D", "E", "F"];
    const rows = letters.map((letter) => rowFor(letter));
    const { deps } = makeCapturedAnalyzeDeps(vi.fn());
    const controller = createShopeeQueueController(deps);

    const calls: Array<{ navigationUrl: string; shopId: string | null; itemId: string | null }> = [];
    const attemptsByUrl = new Map<string, number>();
    const bridge: ShopeeCaptureBridge = {
      state: IDLE_CAPTURE_STATE,
      startCapture: vi.fn((navigationUrl: string, shopId: string | null, itemId: string | null) => {
        calls.push({ navigationUrl, shopId, itemId });
        const attempt = (attemptsByUrl.get(navigationUrl) ?? 0) + 1;

        attemptsByUrl.set(navigationUrl, attempt);
        bridge.state = IDLE_CAPTURE_STATE;

        const captureId = `capture-${navigationUrl}-${attempt}`;

        setTimeout(() => {
          bridge.state =
            navigationUrl === "https://shopee.com.my/product/shop-D/item-D" && attempt === 1
              ? { phase: "failed", captureId, reason: "CAPTURE_IDENTITY_MISMATCH" }
              : { phase: "captured", captureId, facts: { shopId: shopId ?? "unknown", itemId: itemId ?? "unknown", title: "p", currentPrice: 100 } as never };
        }, 5);

        return captureId;
      }),
    };

    controller.setCaptureBridge(bridge);
    await controller.processImportedRows(rows);
    await waitFor(() => controller.getState().processing === false, 8000);

    const rowDCalls = calls.filter((c) => c.navigationUrl === "https://shopee.com.my/product/shop-D/item-D");

    expect(rowDCalls).toHaveLength(2);
    expect(rowDCalls.every((c) => c.shopId === "shop-D" && c.itemId === "item-D")).toBe(true);

    for (const letter of letters) {
      const item = controller.getState().items.find((candidate) => candidate.affiliateUrl === `https://s.shopee.com.my/offer-${letter}`);

      expect(item?.status).toBe("PUBLISHED");
    }
  });

  it("a file row with NO usable Product Link falls back to the existing Offer-Link resolve-and-capture behaviour, unchanged", async () => {
    const analyzeLink = vi.fn().mockResolvedValue({ status: "result", result: { status: "NEEDS_PRODUCT_DATA", shopId: "server-shop", itemId: "server-item" } });
    const { deps } = makeCapturedAnalyzeDeps(analyzeLink);
    const controller = createShopeeQueueController(deps);
    const { bridge, calls } = makeCaptureRecorder();

    controller.setCaptureBridge(bridge);

    // A legacy/TXT-style row with no Product Link at all — never carries
    // expectedShopId/expectedItemId/sourceProductUrl (see import-file-parser.ts's
    // resolveRow: identity is only ever set when a Product Link resolves).
    await controller.processImportedRows([{ affiliateUrl: "https://s.shopee.com.my/legacy-offer" }]);
    await waitFor(() => controller.getState().processing === false, 5000);

    expect(analyzeLink).toHaveBeenCalledWith("https://s.shopee.com.my/legacy-offer");
    expect(calls[0]?.navigationUrl).toBe("https://s.shopee.com.my/legacy-offer");
    expect(controller.getState().items[0].status).toBe("PUBLISHED");
  });

  it("stores the exact Offer Link as the affiliate URL — never the Product Link — and keeps it as the queue item's own affiliateUrl for the public /go CTA", async () => {
    const { deps, analyzeCaptured } = makeCapturedAnalyzeDeps(vi.fn());
    const controller = createShopeeQueueController(deps);
    const { bridge } = makeCaptureRecorder();

    controller.setCaptureBridge(bridge);
    await controller.processImportedRows([rowFor("A")]);
    await waitFor(() => controller.getState().processing === false, 5000);

    const item = controller.getState().items[0];

    expect(item.affiliateUrl).toBe("https://s.shopee.com.my/offer-A");
    expect(analyzeCaptured.mock.calls[0][0]).toBe("https://s.shopee.com.my/offer-A");
  });

  it("file Price never becomes the captured/current price — ShopeeQueueSourceRow carries no price field at all, and the item's currentPrice always comes from the browser capture", async () => {
    const { deps } = makeCapturedAnalyzeDeps(vi.fn());
    const controller = createShopeeQueueController(deps);
    const bridge: ShopeeCaptureBridge = {
      state: IDLE_CAPTURE_STATE,
      startCapture: vi.fn((_navigationUrl: string, shopId: string | null, itemId: string | null) => {
        const captureId = crypto.randomUUID();

        bridge.state = IDLE_CAPTURE_STATE;
        setTimeout(() => {
          // A genuinely captured price, unrelated to anything a CSV "Price"
          // column might have hinted (which ShopeeQueueSourceRow doesn't
          // even carry a field for).
          bridge.state = { phase: "captured", captureId, facts: { shopId: shopId ?? "unknown", itemId: itemId ?? "unknown", title: "p", currentPrice: 555.55 } as never };
        }, 5);

        return captureId;
      }),
    };

    controller.setCaptureBridge(bridge);
    await controller.processImportedRows([rowFor("A")]);
    await waitFor(() => controller.getState().processing === false, 5000);

    expect(controller.getState().items[0].currentPrice).toBe(555.55);
  });
});

// -----------------------------------------------------------------------------
// N (cleanup task section 7): deterministic 10-item regression reproducing the
// ACTUAL async event/render-timing race, not just pure queue objects.
//
// Every other bridge mock in this file synchronously resets `bridge.state =
// IDLE_CAPTURE_STATE` inside `startCapture()`, before any async outcome
// lands. That is NOT how the real `useShopeeCapture()` hook behaves: its
// `setState({ phase: "waiting", captureId })` call only becomes visible to
// an OUTSIDE reader (shopee-queue-controller.ts's `getBridge().state`,
// wired through useShopeeQueue.ts's `useEffect([capture, controller])`)
// after a React commit + effect propagation delay — never synchronously in
// the same tick as `startCapture()` returning. That gap is exactly the
// production bug: `runBrowserCapture`'s FIRST poll (`check()`) runs
// synchronously, in the same tick as `startCapture()`, and previously had
// nothing to distinguish "stale state left over from the PREVIOUS item's
// own capture" from "a genuine result for THIS item" — producing the
// reported odd/even CAPTURE_IDENTITY_MISMATCH alternation.
//
// `makeRealisticRaceBridge` below faithfully reproduces that gap: it never
// touches `state` synchronously inside `startCapture()`, and only updates
// it after a macrotask delay — so the very first synchronous `check()`
// call for item N always sees whatever item N-1's own capture last left
// behind (a genuine "captured"/"failed" terminal phase, not idle) for
// every item after the first. This is the realistic shape the task asked
// for, not a simplified queue-object simulation.
// -----------------------------------------------------------------------------

describe("createShopeeQueueController — 10-item async event/render-timing regression (task section 7, letter N)", () => {
  function makeRealisticRaceBridge(): ShopeeCaptureBridge & { startCapture: ReturnType<typeof vi.fn> } {
    let counter = 0;
    const bridge = {
      state: IDLE_CAPTURE_STATE as ShopeeCaptureState,
      startCapture: vi.fn(),
    };

    bridge.startCapture.mockImplementation((affiliateUrl: string, shopId: string | null, itemId: string | null) => {
      const captureId = `capture-${counter}`;

      counter += 1;

      // Deliberately NOT synchronous, and deliberately does NOT reset
      // `bridge.state` before scheduling — the real hook leaves whatever
      // state was last committed sitting there until its OWN next commit,
      // exactly the gap that produced the production bug.
      setTimeout(() => {
        bridge.state = { phase: "waiting", captureId };

        setTimeout(() => {
          bridge.state = {
            phase: "captured",
            captureId,
            facts: { shopId: shopId ?? affiliateUrl, itemId: itemId ?? affiliateUrl, title: affiliateUrl, currentPrice: 100 } as never,
          };
        }, 15);
      }, 15);

      return captureId;
    });

    return bridge;
  }

  it("N: 10 file-import items, each needing browser capture — every terminal result belongs to exactly ONE queue item, no odd/even cross-contamination", async () => {
    const letters = ["A", "B", "C", "D", "E", "F", "G", "H", "I", "J"];
    const rows: ShopeeQueueSourceRow[] = letters.map((letter) => ({
      affiliateUrl: `https://s.shopee.com.my/row-${letter}`,
      expectedShopId: `shop-${letter}`,
      expectedItemId: `item-${letter}`,
    }));

    const analyzeLink = vi.fn().mockImplementation(() => Promise.resolve({ status: "result" as const, result: { status: "BROWSER_RESOLUTION_REQUIRED" as const } }));
    const analyzeCaptured = vi.fn().mockImplementation((_affiliateUrl: string, facts: unknown) =>
      Promise.resolve({ status: "result" as const, result: { status: "STRONG_DEAL" as const, score: 90, facts } })
    );
    const deps: ShopeeQueueControllerDeps = {
      analyzeLink,
      analyzeCaptured,
      checkExtensionReady: vi.fn().mockResolvedValue(true),
    };
    const controller = createShopeeQueueController(deps);
    const bridge = makeRealisticRaceBridge();

    controller.setCaptureBridge(bridge);

    await controller.processImportedRows(rows);
    await waitFor(() => controller.getState().processing === false, 15000);

    const state = controller.getState();

    expect(state.items).toHaveLength(10);
    // Every single item — odd AND even queue positions alike — reached
    // PUBLISHED with its OWN correct identity. No item was ever resolved
    // using another item's stale leftover capture state.
    expect(bridge.startCapture).toHaveBeenCalledTimes(10);

    for (const letter of letters) {
      const item = state.items.find((candidate) => candidate.affiliateUrl === `https://s.shopee.com.my/row-${letter}`);

      expect(item?.status).toBe("PUBLISHED");
      expect(item?.shopId).toBe(`shop-${letter}`);
      expect(item?.itemId).toBe(`item-${letter}`);
    }
  }, 20000);

  it("without captureId correlation, the same realistic race bridge WOULD misattribute a stale result (proves the fix is load-bearing, not incidental)", async () => {
    // A minimal standalone reproduction of the OLD buggy `runBrowserCapture`
    // (pre-fix): its very first `check()` call only ever tested `!captureState`,
    // never correlating against the captureId `startCapture()` returned.
    function legacyRunBrowserCapture(
      bridge: ShopeeCaptureBridge,
      affiliateUrl: string,
      shopId: string | null,
      itemId: string | null
    ): Promise<ShopeeCaptureState> {
      bridge.startCapture(affiliateUrl, shopId, itemId);

      return new Promise((resolve) => {
        const check = () => {
          const captureState = bridge.state;

          // The bug: no captureId correlation at all — only "does SOME
          // terminal-shaped state exist right now."
          if (!captureState || captureState.phase === "idle" || captureState.phase === "waiting") {
            setTimeout(check, 20);

            return;
          }

          resolve(captureState);
        };

        check();
      });
    }

    const bridge = makeRealisticRaceBridge();

    // Item 1: nothing stale exists yet, so this one is never at risk —
    // exactly matching the production report ("item 1 works").
    const first = await legacyRunBrowserCapture(bridge, "https://s.shopee.com.my/row-1", "shop-1", "item-1");

    expect(first).toMatchObject({ phase: "captured", facts: { shopId: "shop-1" } });

    // Item 2: `legacyRunBrowserCapture` calls `startCapture` for item 2 and
    // immediately, synchronously, calls `check()` in the same tick — at
    // that exact instant `bridge.state` still holds item 1's own leftover
    // "captured" result (the real gap: the new capture's "waiting" state
    // has not been scheduled to land for another 15ms). The legacy check
    // has nothing to tell these apart, so it misattributes item 1's facts
    // to item 2 — the exact reported odd/even bug.
    const second = await legacyRunBrowserCapture(bridge, "https://s.shopee.com.my/row-2", "shop-2", "item-2");

    expect((second as { facts: { shopId: string } }).facts.shopId).toBe("shop-1");
    expect((second as { facts: { shopId: string } }).facts.shopId).not.toBe("shop-2");
  });
});
