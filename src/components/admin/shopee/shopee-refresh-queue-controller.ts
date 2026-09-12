/**
 * Sequential Shopee Refresh Queue runner + Auto Refresh worker (task:
 * "FINALIZE SHOPEE REFRESH AUTOMATION" sections 2-7/12, extended by
 * "CHEAPSKIT PRODUCTION STABILITY HARDENING" Parts 8-11 into the browser
 * Auto Refresh model). A plain, framework-free controller — the SAME
 * architecture as shopee-queue-controller.ts (own closure state,
 * synchronous notify, no React ref/effect-sync gap) — deliberately a
 * SEPARATE module from that one rather than a change to it, per this
 * task's explicit "do not redesign the existing queue/policy system" and
 * "do not modify the previously fixed captureId correlation behavior."
 *
 * What this file does NOT do: parse Shopee pages (content/shopee-capture.js
 * remains the only parser), decide priority/cadence (src/config/
 * shopee-refresh-policy.ts remains the only policy), scrape Shopee from the
 * server (every capture still runs inside the admin's own browser tab), or
 * persist anything about a successful capture (runShopeeDealPipeline's own
 * completeShopeeRefreshJob hook — src/shopee/analyze.ts — already does that
 * automatically the moment analyzeLink/analyzeCaptured below persists a
 * fresh observation; this controller never calls a "complete" action
 * itself). It only claims a bounded batch, drives each claimed listing's
 * URL through the EXISTING resolve -> (browser capture) -> analyze
 * pipeline one at a time, and reports a FAILURE back to the server when an
 * item never reaches a successful observation.
 *
 * Auto Refresh (task Part 8-10): when enabled, this controller schedules
 * its OWN next batch after each one finishes — a busy batch (something was
 * claimed) waits AUTO_BUSY_DELAY_MS before checking again; an empty batch
 * (nothing due) waits the much longer AUTO_IDLE_DELAY_MS. Never polls every
 * second. `scheduleNextAutoTick` is injectable (defaults to
 * `setTimeout`/`clearTimeout`) purely so tests can drive it deterministically
 * without real wall-clock waits.
 */

import { runBrowserCapture, type ShopeeCaptureBridge } from "./shopee-queue-controller";
import { classifyAnalysisResult, classifyCaptureFailure, extractIdentity, needsBrowserCapture } from "./shopee-queue-controller";
import { extractCapturedResult } from "./select-display-result";
import type { CapturedShopeeFacts } from "./useShopeeCapture";
import type { ClaimShopeeRefreshQueueBatchResult } from "./claim-refresh-queue-batch";
import type { ShopeeIntakeActionState } from "@/lib/admin/shopee/types";
import type { ShopeeRefreshFailureKind } from "@/shopee/refresh-queue";

export const DEFAULT_REFRESH_BATCH_SIZE = 10;
/** Auto Refresh's own batch size (task Part 10: "Auto batch size: 5") — deliberately smaller than a manual Start (10), so one auto tick never ties up the extension for too long before re-checking readiness/pause state. */
export const AUTO_REFRESH_BATCH_SIZE = 5;
/** Task Part 10: "After busy batch: wait 5-15 seconds." Midpoint, deterministic — this is a background cadence choice, not a value that needs jitter to be correct. */
export const AUTO_BUSY_DELAY_MS = 10_000;
/** Task Part 10: "When idle: check approximately every 5 minutes." */
export const AUTO_IDLE_DELAY_MS = 5 * 60 * 1000;
/** Task Part 23-P: "repeated Auto worker API failure does not hammer server" — after this many CONSECUTIVE claim-request failures, Auto Refresh disables itself rather than retrying forever on the same short cadence. */
export const MAX_CONSECUTIVE_CLAIM_FAILURES = 3;

export type ShopeeRefreshJobStatus =
  | "PENDING"
  | "RESOLVING"
  | "CAPTURING"
  | "ANALYZING"
  | "SUBMITTING"
  | "UPDATING_LISTING"
  | "DONE"
  | "FAILED"
  | "LOGIN_REQUIRED";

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

/** Task Part 11: distinguishes WHY Auto Refresh stopped itself — never a silent, unexplained halt. */
export type ShopeeAutoPauseReason = "LOGIN_REQUIRED" | "REPEATED_FAILURES" | "SCHEMA_UNAVAILABLE" | null;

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
  /** Task Part 9: "Persist Auto Refresh preference." Whether the auto-tick loop is currently armed. */
  autoEnabled: boolean;
  /** Non-null only while Auto Refresh has stopped ITSELF (never a manual pause) — task Part 11. */
  autoPauseReason: ShopeeAutoPauseReason;
  consecutiveClaimFailures: number;
  todayCompleted: number;
  todayFailed: number;
  todayNeedsAction: number;
}

const INITIAL_STATE: ShopeeRefreshRunnerState = {
  jobs: [],
  claiming: false,
  processing: false,
  paused: false,
  currentJobId: null,
  extensionStatus: "unknown",
  autoEnabled: false,
  autoPauseReason: null,
  consecutiveClaimFailures: 0,
  todayCompleted: 0,
  todayFailed: 0,
  todayNeedsAction: 0,
};

export interface ShopeeRefreshRunnerDeps {
  claimBatch: (batchSize: number) => Promise<ClaimShopeeRefreshQueueBatchResult>;
  analyzeLink: (affiliateUrl: string) => Promise<ShopeeIntakeActionState>;
  analyzeCaptured: (affiliateUrl: string, facts: CapturedShopeeFacts) => Promise<ShopeeIntakeActionState>;
  checkExtensionReady: () => Promise<boolean>;
  recordFailure: (listingId: string, kind: ShopeeRefreshFailureKind) => Promise<void>;
  notifyQueueComplete?: () => void;
  /** Injectable for tests — defaults to real timers. Auto Refresh's own scheduling, never per-second polling (task Part 10/14). */
  scheduleDelay?: (ms: number, callback: () => void) => () => void;
}

function defaultScheduleDelay(ms: number, callback: () => void): () => void {
  const handle = setTimeout(callback, ms);

  return () => clearTimeout(handle);
}

export interface ShopeeRefreshRunnerController {
  getState: () => ShopeeRefreshRunnerState;
  subscribe: (listener: () => void) => () => void;
  setCaptureBridge: (bridge: ShopeeCaptureBridge) => void;
  /** Claims up to `batchSize` jobs and immediately starts processing them sequentially (task section 3: "the user starts the batch once"). */
  start: (batchSize?: number) => Promise<void>;
  /** "Stop After Current Item" (task section 12) — the in-flight job finishes; no new job is started after it. Also disables Auto Refresh (no next tick is scheduled). */
  stopAfterCurrent: () => void;
  /** Task Part 9: turns the Auto Refresh loop on and immediately kicks off its first tick (subject to the same claiming/processing double-click guard as a manual start()). */
  enableAutoRefresh: () => void;
  /** Task Part 9: "Pause Auto Refresh" — stops scheduling further auto ticks; an in-flight batch still finishes normally. */
  disableAutoRefresh: () => void;
  reset: () => void;
}

export function createShopeeRefreshRunnerController(deps: ShopeeRefreshRunnerDeps): ShopeeRefreshRunnerController {
  let state: ShopeeRefreshRunnerState = INITIAL_STATE;
  const listeners = new Set<() => void>();
  let running = false;
  let captureBridge: ShopeeCaptureBridge | null = null;
  const scheduleDelay = deps.scheduleDelay ?? defaultScheduleDelay;
  let cancelAutoTick: (() => void) | null = null;

  function setState(patch: Partial<ShopeeRefreshRunnerState>): void {
    state = { ...state, ...patch };

    for (const listener of listeners) {
      listener();
    }
  }

  function updateJob(queueId: string, patch: Partial<ShopeeRefreshJob>): void {
    setState({ jobs: state.jobs.map((job) => (job.queueId === queueId ? { ...job, ...patch } : job)) });
  }

  function stopAutoTimer(): void {
    if (cancelAutoTick) {
      cancelAutoTick();
      cancelAutoTick = null;
    }
  }

  /** Task Part 11: a Shopee login/verification wall pauses Auto Refresh GLOBALLY, not just the one item — no retry storm against a session that needs a human. */
  function pauseAutoDueTo(reason: Exclude<ShopeeAutoPauseReason, null>): void {
    stopAutoTimer();
    setState({ autoEnabled: false, autoPauseReason: reason });
  }

  async function processOneJob(job: ShopeeRefreshJob): Promise<void> {
    if (!job.productUrl) {
      updateJob(job.queueId, { status: "FAILED", error: "This listing has no stored product URL." });
      setState({ todayFailed: state.todayFailed + 1 });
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
      setState({ todayFailed: state.todayFailed + 1 });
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
        // retried by this runner. Task Part 11: this also pauses Auto
        // Refresh globally — the rest of THIS batch still finishes (a
        // manual Start's remaining items aren't abandoned), but no further
        // auto tick is scheduled until an admin explicitly resumes.
        if (classification.status === "LOGIN_REQUIRED") {
          updateJob(job.queueId, { status: "LOGIN_REQUIRED", error: classification.error });
          setState({ todayNeedsAction: state.todayNeedsAction + 1 });
          await deps.recordFailure(job.listingId, "user_action_required");

          if (state.autoEnabled) {
            pauseAutoDueTo("LOGIN_REQUIRED");
          }

          return;
        }

        updateJob(job.queueId, { status: "FAILED", error: classification.error });
        setState({ todayFailed: state.todayFailed + 1 });
        await deps.recordFailure(job.listingId, "transient");

        return;
      }

      updateJob(job.queueId, { status: "SUBMITTING", title: captured.facts.title });
      finalState = await deps.analyzeCaptured(job.productUrl, captured.facts);
    } else {
      updateJob(job.queueId, { status: "SUBMITTING" });
    }

    if (finalState.status === "error") {
      updateJob(job.queueId, { status: "FAILED", error: finalState.message });
      setState({ todayFailed: state.todayFailed + 1 });
      await deps.recordFailure(job.listingId, "transient");

      return;
    }

    const result = extractCapturedResult(finalState);

    if (!result) {
      updateJob(job.queueId, { status: "FAILED", error: "No result returned." });
      setState({ todayFailed: state.todayFailed + 1 });
      await deps.recordFailure(job.listingId, "transient");

      return;
    }

    const classification = classifyAnalysisResult(result);
    const identity = extractIdentity(result);

    if (classification.status === "TRANSIENT" || classification.status === "FAILED") {
      updateJob(job.queueId, { status: "FAILED", error: classification.error, title: identity.title });
      setState({ todayFailed: state.todayFailed + 1 });
      await deps.recordFailure(job.listingId, "transient");

      return;
    }

    // PUBLISHED or REJECTED — either way, a successful observation was
    // just persisted through the existing pipeline, which already
    // completed this listing's refresh job automatically server-side
    // (completeShopeeRefreshJob, called from inside runShopeeDealPipeline
    // — see this file's own top-of-file doc). Nothing left to call here
    // beyond reflecting it as UPDATING_LISTING -> DONE.
    updateJob(job.queueId, { status: "UPDATING_LISTING", title: identity.title });
    updateJob(job.queueId, { status: "DONE" });
    setState({ todayCompleted: state.todayCompleted + 1 });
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
      scheduleNextAutoTickIfEnabled(false);

      return;
    }

    const result = await deps.claimBatch(batchSize);

    setState({ claiming: false });

    if (result.status !== "ok") {
      // Graceful degradation (task Part 2/18): a schema-unavailable or
      // request-failed claim NEVER crashes this panel — it's reported as
      // a state the UI can render, and Auto Refresh backs off instead of
      // hammering a broken endpoint (task Part 23-P).
      if (result.status === "unavailable") {
        pauseAutoDueTo("SCHEMA_UNAVAILABLE");
        setState({ extensionStatus: "READY" });

        return;
      }

      const failures = state.consecutiveClaimFailures + 1;

      setState({ extensionStatus: "READY", consecutiveClaimFailures: failures });

      if (failures >= MAX_CONSECUTIVE_CLAIM_FAILURES) {
        pauseAutoDueTo("REPEATED_FAILURES");

        return;
      }

      scheduleNextAutoTickIfEnabled(false);

      return;
    }

    setState({ consecutiveClaimFailures: 0 });

    if (result.jobs.length === 0) {
      setState({ extensionStatus: "READY" });
      scheduleNextAutoTickIfEnabled(false);

      return;
    }

    const jobs: ShopeeRefreshJob[] = result.jobs.map((job) => ({
      queueId: job.queueId,
      listingId: job.listingId,
      productUrl: job.productUrl,
      priority: job.priority,
      reason: job.reason,
      status: "PENDING",
    }));

    setState({ extensionStatus: "READY", jobs: [...state.jobs, ...jobs], paused: false });
    // Fire-and-forget (matches shopee-queue-controller.ts's own
    // processLinks): start() itself returns as soon as the batch is
    // claimed and queued — callers that need to know when processing
    // finishes already observe `state.processing` via subscribe(), same
    // as every other caller of this controller. The next Auto Refresh
    // tick is scheduled once this run genuinely finishes, not before.
    void runLoop().then(() => scheduleNextAutoTickIfEnabled(true));
  }

  /** Schedules the next Auto Refresh tick — busy delay if this pass found work, idle delay otherwise. A no-op if Auto Refresh isn't enabled or has since been paused. */
  function scheduleNextAutoTickIfEnabled(wasBusy: boolean): void {
    if (!state.autoEnabled) {
      return;
    }

    stopAutoTimer();

    const delayMs = wasBusy ? AUTO_BUSY_DELAY_MS : AUTO_IDLE_DELAY_MS;

    cancelAutoTick = scheduleDelay(delayMs, () => {
      cancelAutoTick = null;
      void start(AUTO_REFRESH_BATCH_SIZE);
    });
  }

  function enableAutoRefresh(): void {
    if (state.autoEnabled) {
      return;
    }

    setState({ autoEnabled: true, autoPauseReason: null, consecutiveClaimFailures: 0 });
    void start(AUTO_REFRESH_BATCH_SIZE);
  }

  function disableAutoRefresh(): void {
    stopAutoTimer();
    setState({ autoEnabled: false, autoPauseReason: null });
  }

  function stopAfterCurrent(): void {
    stopAutoTimer();
    setState({ paused: true, autoEnabled: false });
  }

  function reset(): void {
    stopAutoTimer();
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
    enableAutoRefresh,
    disableAutoRefresh,
    reset,
  };
}
