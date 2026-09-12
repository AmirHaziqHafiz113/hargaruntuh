import { describe, expect, it, vi } from "vitest";

import {
  AUTO_BUSY_DELAY_MS,
  AUTO_IDLE_DELAY_MS,
  AUTO_REFRESH_BATCH_SIZE,
  createShopeeRefreshRunnerController,
  MAX_CONSECUTIVE_CLAIM_FAILURES,
  type ShopeeRefreshRunnerDeps,
} from "./shopee-refresh-queue-controller";
import type { ShopeeCaptureState } from "./useShopeeCapture";
import type { ClaimedRefreshQueueJob } from "./claim-refresh-queue-batch";

const IDLE_CAPTURE_STATE: ShopeeCaptureState = { phase: "idle" };

function claimedJob(overrides: Partial<ClaimedRefreshQueueJob> = {}): ClaimedRefreshQueueJob {
  return {
    queueId: "listing-1",
    listingId: "listing-1",
    productUrl: "https://shopee.com.my/product-1",
    priority: "P1",
    reason: "ACTIVE_DEAL",
    lastObservedAt: null,
    ...overrides,
  };
}

function strongDealResult() {
  return { status: "result" as const, result: { status: "STRONG_DEAL" as const, score: 85, facts: { shopId: "1", itemId: "1", title: "Widget", currentPrice: 99 } } };
}

/** A fake scheduler: records every scheduled delay/callback pair, never actually waits — the test fires callbacks manually. */
function makeFakeScheduler() {
  const scheduled: Array<{ ms: number; callback: () => void; cancelled: boolean }> = [];

  return {
    scheduled,
    scheduleDelay: (ms: number, callback: () => void) => {
      const entry = { ms, callback, cancelled: false };

      scheduled.push(entry);

      return () => {
        entry.cancelled = true;
      };
    },
    fireLast: async () => {
      const entry = scheduled[scheduled.length - 1];

      if (entry && !entry.cancelled) {
        entry.callback();
      }
      // Let any resulting async work (another claim/start call) settle.
      await new Promise((resolve) => setTimeout(resolve, 0));
      await new Promise((resolve) => setTimeout(resolve, 0));
    },
  };
}

function makeDeps(scheduler: ReturnType<typeof makeFakeScheduler>, overrides: Partial<ShopeeRefreshRunnerDeps> = {}): ShopeeRefreshRunnerDeps {
  return {
    claimBatch: vi.fn().mockResolvedValue({ status: "ok", jobs: [] }),
    analyzeLink: vi.fn().mockResolvedValue(strongDealResult()),
    analyzeCaptured: vi.fn().mockResolvedValue(strongDealResult()),
    checkExtensionReady: vi.fn().mockResolvedValue(true),
    recordFailure: vi.fn().mockResolvedValue(undefined),
    scheduleDelay: scheduler.scheduleDelay,
    ...overrides,
  };
}

async function flush(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
  await new Promise((resolve) => setTimeout(resolve, 0));
}

describe("Auto Refresh worker (task Parts 8-11)", () => {
  it("enableAutoRefresh claims immediately with AUTO_REFRESH_BATCH_SIZE (5)", async () => {
    const scheduler = makeFakeScheduler();
    const deps = makeDeps(scheduler);
    const controller = createShopeeRefreshRunnerController(deps);

    controller.setCaptureBridge({ state: IDLE_CAPTURE_STATE, startCapture: vi.fn() });
    controller.enableAutoRefresh();
    await flush();

    expect(deps.claimBatch).toHaveBeenCalledWith(AUTO_REFRESH_BATCH_SIZE);
    expect(controller.getState().autoEnabled).toBe(true);
  });

  it("Q: Auto Refresh concurrency remains 1 — a batch of 2 jobs is processed sequentially before the next auto tick is even scheduled", async () => {
    const scheduler = makeFakeScheduler();
    const inFlight: number[] = [];
    let maxConcurrent = 0;

    const analyzeLink = vi.fn().mockImplementation(async () => {
      inFlight.push(1);
      maxConcurrent = Math.max(maxConcurrent, inFlight.length);
      await new Promise((resolve) => setTimeout(resolve, 5));
      inFlight.pop();

      return strongDealResult();
    });

    const deps = makeDeps(scheduler, {
      claimBatch: vi.fn().mockResolvedValue({ status: "ok", jobs: [claimedJob({ queueId: "l1" }), claimedJob({ queueId: "l2" })] }),
      analyzeLink,
    });
    const controller = createShopeeRefreshRunnerController(deps);

    controller.setCaptureBridge({ state: IDLE_CAPTURE_STATE, startCapture: vi.fn() });
    controller.enableAutoRefresh();

    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(maxConcurrent).toBe(1);
    expect(scheduler.scheduled.some((entry) => entry.ms === AUTO_BUSY_DELAY_MS)).toBe(true);
  });

  it("schedules the BUSY delay after a batch that found work", async () => {
    const scheduler = makeFakeScheduler();
    const deps = makeDeps(scheduler, { claimBatch: vi.fn().mockResolvedValue({ status: "ok", jobs: [claimedJob()] }) });
    const controller = createShopeeRefreshRunnerController(deps);

    controller.setCaptureBridge({ state: IDLE_CAPTURE_STATE, startCapture: vi.fn() });
    controller.enableAutoRefresh();
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(scheduler.scheduled[scheduler.scheduled.length - 1]?.ms).toBe(AUTO_BUSY_DELAY_MS);
  });

  it("schedules the IDLE delay after a batch that found nothing due", async () => {
    const scheduler = makeFakeScheduler();
    const deps = makeDeps(scheduler); // default: empty batch
    const controller = createShopeeRefreshRunnerController(deps);

    controller.setCaptureBridge({ state: IDLE_CAPTURE_STATE, startCapture: vi.fn() });
    controller.enableAutoRefresh();
    await flush();

    expect(scheduler.scheduled[scheduler.scheduled.length - 1]?.ms).toBe(AUTO_IDLE_DELAY_MS);
  });

  it("P: repeated claim-request failures disable Auto Refresh instead of hammering the server on the same short cadence", async () => {
    const scheduler = makeFakeScheduler();
    const deps = makeDeps(scheduler, { claimBatch: vi.fn().mockResolvedValue({ status: "request_failed" }) });
    const controller = createShopeeRefreshRunnerController(deps);

    controller.setCaptureBridge({ state: IDLE_CAPTURE_STATE, startCapture: vi.fn() });
    controller.enableAutoRefresh();
    await flush();

    // Fire every scheduled tick until the breaker trips or we run out of budget.
    for (let i = 0; i < MAX_CONSECUTIVE_CLAIM_FAILURES + 2 && controller.getState().autoEnabled; i += 1) {
      await scheduler.fireLast();
    }

    expect(controller.getState().autoEnabled).toBe(false);
    expect(controller.getState().autoPauseReason).toBe("REPEATED_FAILURES");
    expect(deps.claimBatch).toHaveBeenCalledTimes(MAX_CONSECUTIVE_CLAIM_FAILURES);
  });

  it("a schema-unavailable claim result pauses Auto Refresh with SCHEMA_UNAVAILABLE, without waiting for repeated failures", async () => {
    const scheduler = makeFakeScheduler();
    const deps = makeDeps(scheduler, { claimBatch: vi.fn().mockResolvedValue({ status: "unavailable", reason: "FEATURE_SCHEMA_MISSING" }) });
    const controller = createShopeeRefreshRunnerController(deps);

    controller.setCaptureBridge({ state: IDLE_CAPTURE_STATE, startCapture: vi.fn() });
    controller.enableAutoRefresh();
    await flush();

    expect(controller.getState().autoEnabled).toBe(false);
    expect(controller.getState().autoPauseReason).toBe("SCHEMA_UNAVAILABLE");
    expect(deps.claimBatch).toHaveBeenCalledTimes(1); // never retried even once
  });

  it("Part 11: a LOGIN_REQUIRED capture pauses Auto Refresh globally — no retry storm against a session that needs a human", async () => {
    const scheduler = makeFakeScheduler();
    const deps = makeDeps(scheduler, {
      claimBatch: vi.fn().mockResolvedValue({ status: "ok", jobs: [claimedJob()] }),
      analyzeLink: vi.fn().mockResolvedValue({ status: "result", result: { status: "NEEDS_PRODUCT_DATA", shopId: "1", itemId: "1" } }),
    });
    const controller = createShopeeRefreshRunnerController(deps);
    const bridge = { state: IDLE_CAPTURE_STATE as ShopeeCaptureState, startCapture: vi.fn() };

    bridge.startCapture.mockImplementation(() => {
      const captureId = "capture-1";

      setTimeout(() => {
        bridge.state = { phase: "failed", captureId, reason: "CAPTURE_LOGIN_REQUIRED" };
      }, 5);

      return captureId;
    });

    controller.setCaptureBridge(bridge);
    controller.enableAutoRefresh();
    // runBrowserCapture (shopee-queue-controller.ts) polls every 200ms —
    // wait past at least one poll tick for it to observe the failure.
    await new Promise((resolve) => setTimeout(resolve, 350));

    expect(controller.getState().autoEnabled).toBe(false);
    expect(controller.getState().autoPauseReason).toBe("LOGIN_REQUIRED");
    // No auto-tick was ever scheduled after the pause.
    expect(scheduler.scheduled.length).toBe(0);
  });

  it("disableAutoRefresh cancels a pending scheduled tick", async () => {
    const scheduler = makeFakeScheduler();
    const deps = makeDeps(scheduler);
    const controller = createShopeeRefreshRunnerController(deps);

    controller.setCaptureBridge({ state: IDLE_CAPTURE_STATE, startCapture: vi.fn() });
    controller.enableAutoRefresh();
    await flush();

    expect(scheduler.scheduled.length).toBeGreaterThan(0);

    controller.disableAutoRefresh();

    expect(scheduler.scheduled[scheduler.scheduled.length - 1]?.cancelled).toBe(true);
    expect(controller.getState().autoEnabled).toBe(false);
  });

  it("enabling Auto Refresh twice in a row does not double-claim", async () => {
    const scheduler = makeFakeScheduler();
    const deps = makeDeps(scheduler);
    const controller = createShopeeRefreshRunnerController(deps);

    controller.setCaptureBridge({ state: IDLE_CAPTURE_STATE, startCapture: vi.fn() });
    controller.enableAutoRefresh();
    controller.enableAutoRefresh();
    await flush();

    expect(deps.claimBatch).toHaveBeenCalledTimes(1);
  });
});
