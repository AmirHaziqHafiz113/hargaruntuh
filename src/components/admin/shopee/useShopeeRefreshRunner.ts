"use client";

/**
 * Thin React wrapper around shopee-refresh-queue-controller.ts — same
 * pattern as useShopeeQueue.ts (useSyncExternalStore over a stable,
 * framework-free controller instance; the capture bridge is handed over
 * via an effect, never a ref read during render).
 *
 * Auto Refresh persistence (task Part 10): the ON/OFF PREFERENCE is stored
 * in `localStorage`, restored on mount — "if browser closes/sleeps, server
 * queue remains safe (leases expire); when browser returns, resume only
 * after auth + extension readiness." Restoring here calls
 * `enableAutoRefresh()`, whose own `start()` already gates on
 * `checkExtensionReady()` and on the admin session (via the server
 * actions it calls) — a stale/expired session simply fails the claim and
 * the controller's own repeated-failure guard pauses itself again, never a
 * retry storm. This is a per-viewer browser convenience, never data the
 * server or other admins need to see — exactly the class of state this
 * project's own artifact/storage conventions reserve for localStorage.
 */

import { useEffect, useState, useSyncExternalStore } from "react";

import { analyzeCapturedShopeeLinkAction, analyzeShopeeLinkForQueueAction } from "@/lib/admin/shopee/actions";
import { recordShopeeRefreshFailureAction } from "@/lib/admin/shopee/refresh-queue-actions";

import { claimShopeeRefreshQueueBatch } from "./claim-refresh-queue-batch";
import {
  createShopeeRefreshRunnerController,
  type ShopeeRefreshRunnerState,
} from "./shopee-refresh-queue-controller";
import { checkShopeeExtensionReady, notifyShopeeQueueComplete, useShopeeCapture } from "./useShopeeCapture";

const AUTO_REFRESH_PREFERENCE_KEY = "cheapskit-shopee-auto-refresh-enabled";

function readAutoRefreshPreference(): boolean {
  try {
    return window.localStorage.getItem(AUTO_REFRESH_PREFERENCE_KEY) === "true";
  } catch {
    return false;
  }
}

function writeAutoRefreshPreference(enabled: boolean): void {
  try {
    window.localStorage.setItem(AUTO_REFRESH_PREFERENCE_KEY, enabled ? "true" : "false");
  } catch {
    // Private browsing / storage disabled — Auto Refresh still works for
    // this page load, it just won't be remembered next time. Never fail
    // the toggle itself over a storage write.
  }
}

export interface UseShopeeRefreshRunnerResult extends ShopeeRefreshRunnerState {
  start: (batchSize?: number) => Promise<void>;
  stopAfterCurrent: () => void;
  enableAutoRefresh: () => void;
  disableAutoRefresh: () => void;
  reset: () => void;
}

export function useShopeeRefreshRunner(): UseShopeeRefreshRunnerResult {
  const capture = useShopeeCapture();

  const [controller] = useState(() =>
    createShopeeRefreshRunnerController({
      claimBatch: claimShopeeRefreshQueueBatch,
      analyzeLink: analyzeShopeeLinkForQueueAction,
      analyzeCaptured: analyzeCapturedShopeeLinkAction,
      checkExtensionReady: checkShopeeExtensionReady,
      recordFailure: recordShopeeRefreshFailureAction,
      notifyQueueComplete: notifyShopeeQueueComplete,
    })
  );

  useEffect(() => {
    controller.setCaptureBridge(capture);
  }, [capture, controller]);

  // Restore the persisted preference exactly once, on mount.
  useEffect(() => {
    if (readAutoRefreshPreference()) {
      controller.enableAutoRefresh();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- run once on mount only, matching this project's other one-time-restore effects
  }, []);

  const state = useSyncExternalStore(controller.subscribe, controller.getState);

  return {
    ...state,
    start: controller.start,
    stopAfterCurrent: controller.stopAfterCurrent,
    enableAutoRefresh: () => {
      writeAutoRefreshPreference(true);
      controller.enableAutoRefresh();
    },
    disableAutoRefresh: () => {
      writeAutoRefreshPreference(false);
      controller.disableAutoRefresh();
    },
    reset: controller.reset,
  };
}
