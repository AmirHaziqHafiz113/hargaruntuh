/**
 * Timing fix for the Shopee file-import targeted category reconciliation.
 *
 * The previous implementation fired `reconcileCategoriesForShopeeBatch()`
 * immediately after calling `queue.processLinks(...)` — but `processLinks`
 * only ENQUEUES the batch and kicks off the existing queue's asynchronous
 * run loop (see shopee-queue-controller.ts's own `runLoop`); the batch's
 * products/listings are not persisted yet at that point, so the targeted
 * pass could run before there was anything to reconcile.
 *
 * This module is the PURE decision logic for "has this specific
 * file-imported batch actually finished processing yet" — framework-free,
 * no React, no timers, no polling. The queue's own existing state (`items`,
 * each with a `status`) is the only signal consulted; this never queries
 * the database itself to check completion.
 *
 * Existing queue processing semantics (shopee-queue-controller.ts) are
 * completely untouched — this module only READS `queue.items`, the same
 * state the UI already renders from.
 */

const TERMINAL_QUEUE_STATUSES = new Set(["PUBLISHED", "REJECTED", "FAILED", "LOGIN_REQUIRED", "DUPLICATE"]);

/** Mirrors ShopeeQueueItemStatus (shopee-queue-controller.ts) as a plain string union — kept decoupled from that module's own type so this file has zero import dependency on it, matching its "pure decision logic" role. */
export function isQueueItemStatusTerminal(status: string): boolean {
  return TERMINAL_QUEUE_STATUSES.has(status);
}

export interface QueueItemStatusInfo {
  affiliateUrl: string;
  status: string;
}

export interface TrackedFileImportBatch {
  /** A unique id for THIS batch (e.g. one per successful file-import Process click) — used only to guard against firing reconciliation twice for the same batch across re-renders (never persisted, never sent anywhere). */
  id: string;
  /** The affiliate URLs the EXISTING queue actually accepted for this batch — i.e. `processLinks()`'s own returned `urls`, already truncated to the existing MAX_QUEUE_ITEMS limit. A URL the queue dropped via truncation was never enqueued at all and must never be waited on. */
  affiliateUrls: string[];
  /** Shopee itemIds gathered from the imported file, scoped to the SAME rows the queue actually accepted (see affiliateUrls). */
  itemIds: string[];
}

/**
 * True once EVERY affiliate URL belonging to this batch has a matching
 * queue item AND that item has reached a terminal status. An empty batch,
 * or a batch whose URLs haven't even appeared in `queueItems` yet, is never
 * considered complete — this only ever turns true once every item the
 * queue actually enqueued for this batch has finished (published, rejected,
 * failed, requires login, or was a duplicate of an earlier item).
 */
export function isFileImportBatchComplete(batch: TrackedFileImportBatch, queueItems: QueueItemStatusInfo[]): boolean {
  if (batch.affiliateUrls.length === 0) {
    return false;
  }

  const statusByUrl = new Map<string, string>();

  for (const item of queueItems) {
    statusByUrl.set(item.affiliateUrl, item.status);
  }

  return batch.affiliateUrls.every((url) => {
    const status = statusByUrl.get(url);

    return status !== undefined && isQueueItemStatusTerminal(status);
  });
}

/**
 * The full trigger decision — pure, called on every queue-state change.
 * Returns the batch to reconcile now, or `null` when either nothing is
 * pending, the pending batch isn't complete yet, or reconciliation has
 * ALREADY fired for this exact batch id (the duplicate-run guard: React
 * re-rendering, or the queue's state object changing again after
 * completion for an unrelated reason, must never fire a second
 * reconciliation for the same batch).
 */
export function selectBatchReadyForReconciliation(
  pendingBatch: TrackedFileImportBatch | null,
  lastReconciledBatchId: string | null,
  queueItems: QueueItemStatusInfo[]
): TrackedFileImportBatch | null {
  if (!pendingBatch) {
    return null;
  }

  if (pendingBatch.id === lastReconciledBatchId) {
    return null;
  }

  if (!isFileImportBatchComplete(pendingBatch, queueItems)) {
    return null;
  }

  return pendingBatch;
}
