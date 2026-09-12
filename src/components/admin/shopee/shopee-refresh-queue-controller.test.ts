import { describe, expect, it, vi } from "vitest";

import { createShopeeRefreshRunnerController, selectNextRefreshJob, type ShopeeRefreshRunnerDeps } from "./shopee-refresh-queue-controller";
import type { ShopeeCaptureBridge } from "./shopee-queue-controller";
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

function claimOk(jobs: ClaimedRefreshQueueJob[]) {
  return { status: "ok" as const, jobs };
}

function strongDealResult(overrides: Record<string, unknown> = {}) {
  return {
    status: "result" as const,
    result: {
      status: "STRONG_DEAL",
      score: 85,
      facts: { shopId: "1", itemId: "1", title: "Widget", currentPrice: 99 },
      ...overrides,
    },
  };
}

function needsCaptureResult(overrides: Record<string, unknown> = {}) {
  return { status: "result" as const, result: { status: "NEEDS_PRODUCT_DATA" as const, shopId: "1", itemId: "1", ...overrides } };
}

function makeDeps(overrides: Partial<ShopeeRefreshRunnerDeps> = {}): ShopeeRefreshRunnerDeps {
  return {
    claimBatch: vi.fn().mockResolvedValue(claimOk([claimedJob()])),
    analyzeLink: vi.fn().mockResolvedValue(strongDealResult()),
    analyzeCaptured: vi.fn().mockResolvedValue(strongDealResult()),
    checkExtensionReady: vi.fn().mockResolvedValue(true),
    recordFailure: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

async function waitFor(predicate: () => boolean, timeoutMs = 2000): Promise<void> {
  const start = Date.now();

  while (!predicate()) {
    if (Date.now() - start > timeoutMs) {
      throw new Error("waitFor timed out");
    }

    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

/** Same convention as shopee-queue-controller.test.ts's makeSequencedCaptureBridge — one outcome per startCapture() call. */
function makeSequencedCaptureBridge(
  outcomes: Array<Omit<Extract<ShopeeCaptureState, { phase: "failed" }>, "captureId"> | Omit<Extract<ShopeeCaptureState, { phase: "captured" }>, "captureId">>
): ShopeeCaptureBridge & { startCapture: ReturnType<typeof vi.fn> } {
  let attempt = 0;
  const bridge = { state: IDLE_CAPTURE_STATE as ShopeeCaptureState, startCapture: vi.fn() };

  bridge.startCapture.mockImplementation(() => {
    const outcome = outcomes[Math.min(attempt, outcomes.length - 1)];
    const captureId = `capture-${attempt}`;

    attempt += 1;
    bridge.state = IDLE_CAPTURE_STATE;
    setTimeout(() => {
      bridge.state = { ...outcome, captureId } as ShopeeCaptureState;
    }, 10);

    return captureId;
  });

  return bridge;
}

describe("selectNextRefreshJob", () => {
  it("never selects a job while paused", () => {
    const jobs = [{ queueId: "a", listingId: "a", productUrl: null, priority: "P1", reason: "ACTIVE_DEAL", status: "PENDING" as const }];

    expect(selectNextRefreshJob(jobs, true)).toBeNull();
    expect(selectNextRefreshJob(jobs, false)).toEqual(jobs[0]);
  });
});

describe("createShopeeRefreshRunnerController", () => {
  it("K: viewing/constructing the controller never claims work — only start() does", () => {
    const deps = makeDeps();

    createShopeeRefreshRunnerController(deps);

    expect(deps.claimBatch).not.toHaveBeenCalled();
  });

  it("H: rendering/subscribing to the controller never claims work on its own", async () => {
    const deps = makeDeps();
    const controller = createShopeeRefreshRunnerController(deps);

    controller.setCaptureBridge({ state: IDLE_CAPTURE_STATE, startCapture: vi.fn() });
    controller.subscribe(() => {});
    await new Promise((resolve) => setTimeout(resolve, 10));

    expect(deps.claimBatch).not.toHaveBeenCalled();
  });

  it("I: a single Start click issues exactly one claimBatch call", async () => {
    const deps = makeDeps();
    const controller = createShopeeRefreshRunnerController(deps);

    controller.setCaptureBridge({ state: IDLE_CAPTURE_STATE, startCapture: vi.fn() });

    await controller.start(10);
    await waitFor(() => controller.getState().processing === false);

    expect(deps.claimBatch).toHaveBeenCalledTimes(1);
  });

  it("J: calling start() twice in immediate succession (double-click) issues only one claimBatch call", async () => {
    let resolveReady: (value: boolean) => void = () => {};
    const checkExtensionReady = vi.fn().mockImplementation(() => new Promise((resolve) => (resolveReady = resolve)));
    const deps = makeDeps({ checkExtensionReady });
    const controller = createShopeeRefreshRunnerController(deps);

    controller.setCaptureBridge({ state: IDLE_CAPTURE_STATE, startCapture: vi.fn() });

    const firstCall = controller.start(10);
    const secondCall = controller.start(10); // the "double-click" — fired while the first is still checking readiness

    expect(controller.getState().claiming).toBe(true);

    resolveReady(true);
    await Promise.all([firstCall, secondCall]);
    await waitFor(() => controller.getState().processing === false);

    expect(deps.claimBatch).toHaveBeenCalledTimes(1);
  });

  it("a third start() call while a claimed batch is still processing is also a no-op", async () => {
    const deps = makeDeps({
      analyzeLink: vi.fn().mockImplementation(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));

        return strongDealResult();
      }),
    });
    const controller = createShopeeRefreshRunnerController(deps);

    controller.setCaptureBridge({ state: IDLE_CAPTURE_STATE, startCapture: vi.fn() });

    await controller.start(10);
    await waitFor(() => controller.getState().processing === true);

    await controller.start(10); // clicked again while the batch is still being processed

    await waitFor(() => controller.getState().processing === false);

    expect(deps.claimBatch).toHaveBeenCalledTimes(1);
  });

  it("B: one start() call processes every job in the claimed batch", async () => {
    const deps = makeDeps({ claimBatch: vi.fn().mockResolvedValue(claimOk([claimedJob({ queueId: "l1", listingId: "l1" }), claimedJob({ queueId: "l2", listingId: "l2" })])) });
    const controller = createShopeeRefreshRunnerController(deps);

    controller.setCaptureBridge({ state: IDLE_CAPTURE_STATE, startCapture: vi.fn() });

    await controller.start(10);
    await waitFor(() => controller.getState().processing === false);

    const state = controller.getState();

    expect(state.jobs).toHaveLength(2);
    expect(state.jobs.every((job) => job.status === "DONE")).toBe(true);
    expect(deps.claimBatch).toHaveBeenCalledWith(10);
  });

  it("C: concurrency never exceeds 1 — the second job's analyzeLink is never called until the first job's full capture+analyze has resolved", async () => {
    const inFlight: number[] = [];
    let maxConcurrent = 0;

    const analyzeLink = vi.fn().mockImplementation(async () => {
      inFlight.push(1);
      maxConcurrent = Math.max(maxConcurrent, inFlight.length);
      await new Promise((resolve) => setTimeout(resolve, 15));
      inFlight.pop();

      return strongDealResult();
    });

    const deps = makeDeps({
      claimBatch: vi.fn().mockResolvedValue(claimOk([claimedJob({ queueId: "l1", listingId: "l1" }), claimedJob({ queueId: "l2", listingId: "l2" })])),
      analyzeLink,
    });
    const controller = createShopeeRefreshRunnerController(deps);

    controller.setCaptureBridge({ state: IDLE_CAPTURE_STATE, startCapture: vi.fn() });

    await controller.start(10);
    await waitFor(() => controller.getState().processing === false);

    expect(maxConcurrent).toBe(1);
    expect(analyzeLink).toHaveBeenCalledTimes(2);
  });

  it("D/E: a successful browser capture completes the job whose captureId it belongs to, never a different queued item", async () => {
    const deps = makeDeps({
      claimBatch: vi.fn().mockResolvedValue(claimOk([claimedJob({ queueId: "l1", listingId: "l1" }), claimedJob({ queueId: "l2", listingId: "l2" })])),
      analyzeLink: vi.fn().mockResolvedValue(needsCaptureResult()),
      analyzeCaptured: vi.fn().mockImplementation((url: string) => Promise.resolve(strongDealResult({ facts: { shopId: "1", itemId: "1", title: url, currentPrice: 1 } }))),
    });
    const controller = createShopeeRefreshRunnerController(deps);
    const bridge = makeSequencedCaptureBridge([
      { phase: "captured", facts: { shopId: "1", itemId: "1", title: "A", currentPrice: 1 } as never },
      { phase: "captured", facts: { shopId: "1", itemId: "1", title: "B", currentPrice: 1 } as never },
    ]);

    controller.setCaptureBridge(bridge);

    await controller.start(10);
    await waitFor(() => controller.getState().processing === false);

    const state = controller.getState();

    expect(state.jobs.find((job) => job.queueId === "l1")?.status).toBe("DONE");
    expect(state.jobs.find((job) => job.queueId === "l2")?.status).toBe("DONE");
    expect(bridge.startCapture).toHaveBeenCalledTimes(2);
  });

  it("F: a bounded (non-login) capture failure marks the job FAILED and reports a 'transient' failure — no automatic retry loop", async () => {
    const recordFailure = vi.fn().mockResolvedValue(undefined);
    const deps = makeDeps({ analyzeLink: vi.fn().mockResolvedValue(needsCaptureResult()), recordFailure });
    const controller = createShopeeRefreshRunnerController(deps);
    const bridge = makeSequencedCaptureBridge([{ phase: "failed", reason: "CAPTURE_TIMEOUT" }]);

    controller.setCaptureBridge(bridge);

    await controller.start(10);
    await waitFor(() => controller.getState().processing === false);

    const state = controller.getState();

    expect(state.jobs[0].status).toBe("FAILED");
    expect(bridge.startCapture).toHaveBeenCalledTimes(1); // no retry
    expect(recordFailure).toHaveBeenCalledWith("listing-1", "transient");
  });

  it("G/H: a login/verification wall marks the job LOGIN_REQUIRED, reports 'user_action_required', and never bypasses/retries", async () => {
    const recordFailure = vi.fn().mockResolvedValue(undefined);
    const deps = makeDeps({ analyzeLink: vi.fn().mockResolvedValue(needsCaptureResult()), recordFailure });
    const controller = createShopeeRefreshRunnerController(deps);
    const bridge = makeSequencedCaptureBridge([{ phase: "failed", reason: "CAPTURE_LOGIN_REQUIRED" }]);

    controller.setCaptureBridge(bridge);

    await controller.start(10);
    await waitFor(() => controller.getState().processing === false);

    const state = controller.getState();

    expect(state.jobs[0].status).toBe("LOGIN_REQUIRED");
    expect(bridge.startCapture).toHaveBeenCalledTimes(1);
    expect(recordFailure).toHaveBeenCalledWith("listing-1", "user_action_required");
  });

  it("a LOGIN_REQUIRED item does not block the rest of the batch from processing", async () => {
    const deps = makeDeps({
      claimBatch: vi.fn().mockResolvedValue(claimOk([claimedJob({ queueId: "l1", listingId: "l1" }), claimedJob({ queueId: "l2", listingId: "l2" })])),
      analyzeLink: vi.fn().mockResolvedValue(needsCaptureResult()),
    });
    const controller = createShopeeRefreshRunnerController(deps);
    const bridge = makeSequencedCaptureBridge([
      { phase: "failed", reason: "CAPTURE_LOGIN_REQUIRED" },
      { phase: "captured", facts: { shopId: "1", itemId: "1", title: "B", currentPrice: 1 } as never },
    ]);

    controller.setCaptureBridge(bridge);

    await controller.start(10);
    await waitFor(() => controller.getState().processing === false);

    const state = controller.getState();

    expect(state.jobs.find((job) => job.queueId === "l1")?.status).toBe("LOGIN_REQUIRED");
    expect(state.jobs.find((job) => job.queueId === "l2")?.status).toBe("DONE");
  });

  it("does not claim a batch when the extension is not connected", async () => {
    const deps = makeDeps({ checkExtensionReady: vi.fn().mockResolvedValue(false) });
    const controller = createShopeeRefreshRunnerController(deps);

    await controller.start(10);

    expect(deps.claimBatch).not.toHaveBeenCalled();
    expect(controller.getState().extensionStatus).toBe("NOT_CONNECTED");
  });

  it("stopAfterCurrent lets the in-flight job finish but starts no further job", async () => {
    const deps = makeDeps({
      claimBatch: vi.fn().mockResolvedValue(claimOk([claimedJob({ queueId: "l1", listingId: "l1" }), claimedJob({ queueId: "l2", listingId: "l2" })])),
      analyzeLink: vi.fn().mockImplementation(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));

        return strongDealResult();
      }),
    });
    const controller = createShopeeRefreshRunnerController(deps);

    controller.setCaptureBridge({ state: IDLE_CAPTURE_STATE, startCapture: vi.fn() });

    const started = controller.start(10);

    await waitFor(() => controller.getState().currentJobId !== null);
    controller.stopAfterCurrent();
    await started;
    await waitFor(() => controller.getState().processing === false);

    const state = controller.getState();
    const doneCount = state.jobs.filter((job) => job.status === "DONE").length;
    const pendingCount = state.jobs.filter((job) => job.status === "PENDING").length;

    expect(doneCount).toBe(1);
    expect(pendingCount).toBe(1);
  });
});
