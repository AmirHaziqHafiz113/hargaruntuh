"use client";

/**
 * Thin React wrapper around shopee-queue-controller.ts (task Part A, plus
 * the "pending forever" production bug fix — see that module's own
 * top-of-file doc for the full root-cause explanation). ALL actual queue
 * state and control logic lives in the controller, which has zero React
 * dependency; this hook only creates one controller instance per component
 * lifetime and subscribes to it via `useSyncExternalStore` — React's own
 * blessed mechanism for exactly this "external, synchronously-mutated
 * store" shape, precisely because it never introduces the kind of
 * effect-timing gap that caused the original bug.
 *
 * V1 storage note (task section 10): queue state lives ONLY in memory for
 * this page's lifetime — there is no queue table (no existing schema fits
 * a per-link queue) and no migration is added for one. Reloading or
 * navigating away mid-batch loses queue progress — already-published/
 * expired deals are unaffected (durably persisted by the reused pipeline
 * the moment they happen); re-processing an already-published item is safe
 * and cheap (the existing ALREADY_EXISTS short-circuit in
 * src/shopee/analyze.ts handles it without a duplicate write or AI call).
 */

import { useEffect, useState, useSyncExternalStore } from "react";

import {
  analyzeCapturedShopeeLinkAction,
  analyzeShopeeLinkForQueueAction,
} from "@/lib/admin/shopee/actions";

import {
  checkShopeeExtensionReady,
  notifyShopeeQueueComplete,
  useShopeeCapture,
} from "./useShopeeCapture";
import {
  createShopeeQueueController,
  type ParsedQueueInput,
  type ParsedQueueRows,
  type ShopeeQueueSourceRow,
  type ShopeeQueueState,
} from "./shopee-queue-controller";

export {
  MAX_ITEM_RETRIES,
  MAX_QUEUE_ITEMS,
  buildImportedQueueItems,
  buildQueueItems,
  classifyAnalysisResult,
  classifyCaptureFailure,
  dedupeAndTruncateImportedRows,
  findEarlierDuplicate,
  findIdentityConflict,
  needsBrowserCapture,
  parseQueueInput,
  resolveExpectedIdentity,
  selectNextQueueItem,
  shouldRetryTransientFailure,
  type AffiliateLinkIdentityConflict,
  type ParsedQueueInput,
  type ParsedQueueRows,
  type ShopeeQueueItem,
  type ShopeeQueueItemStatus,
  type ShopeeQueueSourceRow,
} from "./shopee-queue-controller";

export interface UseShopeeQueueResult extends ShopeeQueueState {
  processLinks: (rawText: string) => Promise<ParsedQueueInput>;
  processImportedRows: (rows: ShopeeQueueSourceRow[]) => Promise<ParsedQueueRows>;
  pause: () => void;
  resume: () => void;
  retryItem: (itemId: string) => void;
  reset: () => void;
}

export function useShopeeQueue(): UseShopeeQueueResult {
  const capture = useShopeeCapture();

  // A stable controller instance, created exactly once. `useState`'s lazy
  // initializer (not `useRef`) is deliberate — this project's lint rules
  // (react-hooks/refs) disallow reading OR PASSING a ref anywhere in a
  // render's own body. The setter is never called again — this is purely
  // "create once, keep stable," the same role `useRef` would otherwise
  // play, without needing one.
  const [controller] = useState(() =>
    createShopeeQueueController({
      analyzeLink: analyzeShopeeLinkForQueueAction,
      analyzeCaptured: analyzeCapturedShopeeLinkAction,
      checkExtensionReady: checkShopeeExtensionReady,
      notifyQueueComplete: notifyShopeeQueueComplete,
    })
  );

  // Hands the controller the LATEST capture bridge every time it changes —
  // see ShopeeCaptureBridge's own doc (shopee-queue-controller.ts) for why
  // this is a setter called from an effect rather than a ref passed at
  // construction time.
  useEffect(() => {
    controller.setCaptureBridge(capture);
  }, [capture, controller]);

  const state = useSyncExternalStore(controller.subscribe, controller.getState);

  return {
    ...state,
    processLinks: controller.processLinks,
    processImportedRows: controller.processImportedRows,
    pause: controller.pause,
    resume: controller.resume,
    retryItem: controller.retryItem,
    reset: controller.reset,
  };
}
