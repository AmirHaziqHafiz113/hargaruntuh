/**
 * Sequential Shopee Refresh Queue runner (task: "FINALIZE SHOPEE REFRESH
 * AUTOMATION", sections 2-7/12). A plain, framework-free controller — the
 * SAME architecture as shopee-queue-controller.ts (own closure state,
 * synchronous notify, no React ref/effect-sync gap) — deliberately a
 * SEPARATE module from that one rather than a change to it, per this
 * task's explicit "do not redesign the existing queue/policy system" and
 * "do not modify the previously fixed captureId correlation behavior."
 *
 * What this file does NOT do: parse Shopee pages (content/shopee-capture.js
 * remains the only parser), decide priority/cadence (src/config/
 * shopee-refresh-policy.ts remains the only policy), or persist anything
 * about a successful capture (runShopeeDealPipeline's own
 * completeShopeeRefreshJob hook — src/shopee/analyze.ts — already does that
 * automatically the moment analyzeLink/analyzeCaptured below persists a
 * fresh observation; this controller never calls a "complete" action
 * itself). It only claims a bounded batch, drives each claimed listing's
 * URL through the EXISTING resolve -> (browser capture) -> analyze
 * pipeline one at a time, and reports a FAILURE back to the server when an
 * item never reaches a successful observation.
 */

import { runBrowserCapture, type ShopeeCaptureBridge } from "./shopee-queue-controller";
import { classifyAnalysisResult, classifyCaptureFailure, extractIdentity, needsBrowserCapture } from "./shopee-queue-controller";
import { extractCapturedResult } from "./select-display-result";
import type { CapturedShopeeFacts } from "./useShopeeCapture";
import type { ClaimedRefreshQueueJob } from "./claim-refresh-queue-batch";
import type { ShopeeIntakeActionState } from "@/lib/admin/shopee/types";
import type { ShopeeRefreshFailureKind } from "@/shopee/refresh-queue";

export const DEFAULT_REFRESH_BATCH_SIZE = 10;

export type ShopeeRefreshJobStatus = "PENDING" | "RESOLVING" | "CAPTURING" | "ANALYZING" | "DONE" | "FAILED" | "LOGIN_REQUIRED";

export interface ShopeeRefreshJob {
  queueId: string;
  listingId: string;
  productUrl: string | null;
  priority: string;
  reason: string;
  status: ShopeeRefreshJobStatus;
  title?: string;
  error?: string;
}

/** At most one non-terminal job is ever selected, and never while paused — same "concurrency never exceeds 1" guarantee as shopee-queue-controller.ts's selectNextQueueItem, enforced by construction rather than a lock. */
export function selectNextRefreshJob(jobs: ShopeeRefreshJob[], paused: boolean): ShopeeRefreshJob | null {
  if (paused) {
    return null;
  }

  return jobs.find((job) => job.status === "PENDING") ?? null;
}

export type ShopeeRefreshExtensionStatus = "unknown" | "checking" | "READY" | "NOT_CONNECTED";

export interface ShopeeRefreshRunnerState {
  jobs: ShopeeRefreshJob[];
  /**
   * True from the moment `start()` is called until its extension-readiness
   * check + batch claim have both resolved — BEFORE `processing` (which
   * only turns true once `runLoop` actually starts working through the
   * claimed jobs). A UI's Start button should disable on `claiming ||
   * processing`, not `processing` alone — see `start()`'s own doc for why
   * (task section 6: double-click safety).
   */
  claiming: boolean;
  processing: boolean;
  paused: boolean;
  currentJobId: string | null;
  extensionStatus: ShopeeRefreshExtensionStatus;
}

const INITIAL_STATE: ShopeeRefreshRunnerState = {
  jobs: [],
  claiming: false,
  processing: false,
  paused: false,
  currentJobId: null,
  extensionStatus: "unknown",
};

export interface ShopeeRefreshRunnerDeps {
  claimBatch: (batchSize: number) => Promise<ClaimedRefreshQueueJob[]>;
  analyzeLink: (affiliateUrl: string) => Promise<ShopeeIntakeActionState>;
  analyzeCaptured: (affiliateUrl: string, facts: CapturedShopeeFacts) => Promise<ShopeeIntakeActionState>;
  checkExtensionReady: () => Promise<boolean>;
  recordFailure: (listingId: string, kind: ShopeeRefreshFailureKind) => Promise<void>;
  notifyQueueComplete?: () => void;
}

export interface ShopeeRefreshRunnerController {
  getState: () => ShopeeRefreshRunnerState;
  subscribe: (listener: () => void) => () => void;
  setCaptureBridge: (bridge: ShopeeCaptureBridge) => void;
  /** Claims up to `batchSize` jobs and immediately starts processing them sequentially (task section 3: "the user starts the batch once"). */
  start: (batchSize?: number) => Promise<void>;
  /** "Stop After Current Item" (task section 12) — the in-flight job finishes; no new job is started after it. */
  stopAfterCurrent: () => void;
  reset: () => void;
}

export function createShopeeRefreshRunnerController(deps: ShopeeRefreshRunnerDeps): ShopeeRefreshRunnerController {
  let state: ShopeeRefreshRunnerState = INITIAL_STATE;
  const listeners = new Set<() => void>();
  let running = false;
  let captureBridge: ShopeeCaptureBridge | null = null;

  function setState(patch: Partial<ShopeeRefreshRunnerState>): void {
    state = { ...state, ...patch };

    for (const listener of listeners) {
      listener();
    }
  }

  function updateJob(queueId: string, patch: Partial<ShopeeRefreshJob>): void {
    setState({ jobs: state.jobs.map((job) => (job.queueId === queueId ? { ...job, ...patch } : job)) });
  }

  async function processOneJob(job: ShopeeRefreshJob): Promise<void> {
    if (!job.productUrl) {
      updateJob(job.queueId, { status: "FAILED", error: "This listing has no stored product URL." });
      await deps.recordFailure(job.listingId, "transient");

      return;
    }

    updateJob(job.queueId, { status: "RESOLVING" });

    // Steps 1-5 of the task's own "use the existing capture mechanism"
    // spec — this is EXACTLY shopee-queue-controller.ts's non-file-import
    // path (analyzeLink -> maybe browser capture -> analyzeCaptured), the
    // one already-proven engine, never a second parser or a second
    // ingestion path.
    const actionState = await deps.analyzeLink(job.productUrl);

    if (actionState.status !== "result") {
      updateJob(job.queueId, { status: "FAILED", error: actionState.status === "error" ? actionState.message : "No result returned." });
      await deps.recordFailure(job.listingId, "transient");

      return;
    }

    let finalState: ShopeeIntakeActionState = actionState;

    if (needsBrowserCapture(actionState.result)) {
      const identity = extractIdentity(actionState.result);

      updateJob(job.queueId, { status: "CAPTURING" });

      const captured = await runBrowserCapture(
        () => captureBridge,
        job.productUrl,
        identity.shopId ?? null,
        identity.itemId ?? null,
        job.queueId
      );

      if (captured.status !== "captured") {
        const classification = classifyCaptureFailure(captured.reason);

        // task section 6: STOP automatic processing for this item on a
        // login/CAPTCHA/verification wall — never bypassed, never
        // retried by this runner. The rest of the batch is unaffected
        // (runLoop below simply moves on to the next job).
        if (classification.status === "LOGIN_REQUIRED") {
          updateJob(job.queueId, { status: "LOGIN_REQUIRED", error: classification.error });
          await deps.recordFailure(job.listingId, "user_action_required");

          return;
        }

        updateJob(job.queueId, { status: "FAILED", error: classification.error });
        await deps.recordFailure(job.listingId, "transient");

        return;
      }

      updateJob(job.queueId, { status: "ANALYZING", title: captured.facts.title });
      finalState = await deps.analyzeCaptured(job.productUrl, captured.facts);
    } else {
      updateJob(job.queueId, { status: "ANALYZING" });
    }

    if (finalState.status === "error") {
      updateJob(job.queueId, { status: "FAILED", error: finalState.message });
      await deps.recordFailure(job.listingId, "transient");

      return;
    }

    const result = extractCapturedResult(finalState);

    if (!result) {
      updateJob(job.queueId, { status: "FAILED", error: "No result returned." });
      await deps.recordFailure(job.listingId, "transient");

      return;
    }

    const classification = classifyAnalysisResult(result);
    const identity = extractIdentity(result);

    if (classification.status === "TRANSIENT" || classification.status === "FAILED") {
      updateJob(job.queueId, { status: "FAILED", error: classification.error, title: identity.title });
      await deps.recordFailure(job.listingId, "transient");

      return;
    }

    // PUBLISHED or REJECTED — either way, a successful observation was
    // just persisted through the existing pipeline, which already
    // completed this listing's refresh job automatically server-side
    // (completeShopeeRefreshJob, called from inside runShopeeDealPipeline
    // — see this file's own top-of-file doc). Nothing left to call here.
    updateJob(job.queueId, { status: "DONE", title: identity.title });
  }

  async function runLoop(): Promise<void> {
    if (running) {
      return;
    }

    running = true;
    setState({ processing: true });

    try {
      // Concurrency = 1 by construction (task section 4) — never opens a
      // second Shopee tab until the current job's full completion
      // (including any browser capture) has been awaited.
      while (true) {
        const next = selectNextRefreshJob(state.jobs, state.paused);

        if (!next) {
          break;
        }

        setState({ currentJobId: next.queueId });
        await processOneJob(next);
        setState({ currentJobId: null });
      }
    } finally {
      running = false;
      setState({ processing: false });

      const stillHasPending = state.jobs.some((job) => job.status === "PENDING");

      if (!stillHasPending) {
        deps.notifyQueueComplete?.();
      }
    }
  }

  async function start(batchSize: number = DEFAULT_REFRESH_BATCH_SIZE): Promise<void> {
    // Double-click safety (task section 6): a second start() call while a
    // claim is already in flight, or while the previously-claimed batch is
    // still being processed, is a silent no-op — never a second
    // concurrent POST /api/admin/shopee/refresh-queue claim from the same
    // UI session. The database's own atomic claim guard
    // (UPDATE...WHERE queue_status='pending') remains the ultimate
    // protection against two DIFFERENT sessions claiming the same job;
    // this is an additional, cheaper guard against the much more common
    // case of one impatient double-click in this same tab.
    if (state.claiming || state.processing) {
      return;
    }

    setState({ claiming: true, extensionStatus: "checking" });

    const ready = await deps.checkExtensionReady();

    if (!ready) {
      // Never claims a batch if the extension can't process it (task
      // section 2's own "do not embed a secret" architecture depends on
      // the extension being present and connected) — mirrors
      // shopee-queue-controller.ts's processLinks' identical guard.
      setState({ claiming: false, extensionStatus: "NOT_CONNECTED" });

      return;
    }

    const claimed = await deps.claimBatch(batchSize);

    setState({ claiming: false });

    if (claimed.length === 0) {
      setState({ extensionStatus: "READY" });

      return;
    }

    const jobs: ShopeeRefreshJob[] = claimed.map((job) => ({
      queueId: job.queueId,
      listingId: job.listingId,
      productUrl: job.productUrl,
      priority: job.priority,
      reason: job.reason,
      status: "PENDING",
    }));

    setState({ extensionStatus: "READY", jobs: [...state.jobs, ...jobs], paused: false });
    void runLoop();
  }

  function stopAfterCurrent(): void {
    setState({ paused: true });
  }

  function reset(): void {
    state = INITIAL_STATE;
    deps.notifyQueueComplete?.();

    for (const listener of listeners) {
      listener();
    }
  }

  return {
    getState: () => state,
    subscribe: (listener) => {
      listeners.add(listener);

      return () => {
        listeners.delete(listener);
      };
    },
    setCaptureBridge: (bridge) => {
      captureBridge = bridge;
    },
    start,
    stopAfterCurrent,
    reset,
  };
}
