"use client";

/**
 * Thin React wrapper around shopee-refresh-queue-controller.ts — same
 * pattern as useShopeeQueue.ts (useSyncExternalStore over a stable,
 * framework-free controller instance; the capture bridge is handed over
 * via an effect, never a ref read during render).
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

export interface UseShopeeRefreshRunnerResult extends ShopeeRefreshRunnerState {
  start: (batchSize?: number) => Promise<void>;
  stopAfterCurrent: () => void;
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

  const state = useSyncExternalStore(controller.subscribe, controller.getState);

  return {
    ...state,
    start: controller.start,
    stopAfterCurrent: controller.stopAfterCurrent,
    reset: controller.reset,
  };
}
