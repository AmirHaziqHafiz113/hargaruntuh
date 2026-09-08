import { describe, expect, it } from "vitest";

import {
  isFileImportBatchComplete,
  isQueueItemStatusTerminal,
  selectBatchReadyForReconciliation,
  type QueueItemStatusInfo,
  type TrackedFileImportBatch,
} from "./file-import-batch-tracking";

const URL_A = "https://s.shopee.com.my/aAAAAA";
const URL_B = "https://s.shopee.com.my/bBBBBB";

function batch(overrides: Partial<TrackedFileImportBatch> = {}): TrackedFileImportBatch {
  return { id: "batch-1", affiliateUrls: [URL_A, URL_B], itemIds: ["111", "222"], ...overrides };
}

function item(affiliateUrl: string, status: string): QueueItemStatusInfo {
  return { affiliateUrl, status };
}

describe("isQueueItemStatusTerminal", () => {
  it("PENDING/RESOLVING/CAPTURING/ANALYZING are not terminal", () => {
    expect(isQueueItemStatusTerminal("PENDING")).toBe(false);
    expect(isQueueItemStatusTerminal("RESOLVING")).toBe(false);
    expect(isQueueItemStatusTerminal("CAPTURING")).toBe(false);
    expect(isQueueItemStatusTerminal("ANALYZING")).toBe(false);
  });

  it("PUBLISHED/REJECTED/FAILED/LOGIN_REQUIRED/DUPLICATE are terminal", () => {
    expect(isQueueItemStatusTerminal("PUBLISHED")).toBe(true);
    expect(isQueueItemStatusTerminal("REJECTED")).toBe(true);
    expect(isQueueItemStatusTerminal("FAILED")).toBe(true);
    expect(isQueueItemStatusTerminal("LOGIN_REQUIRED")).toBe(true);
    expect(isQueueItemStatusTerminal("DUPLICATE")).toBe(true);
  });
});

describe("isFileImportBatchComplete", () => {
  it("2: is false while any batch item is still WORKING (RESOLVING/CAPTURING/ANALYZING) or WAITING (PENDING)", () => {
    expect(isFileImportBatchComplete(batch(), [item(URL_A, "PUBLISHED"), item(URL_B, "PENDING")])).toBe(false);
    expect(isFileImportBatchComplete(batch(), [item(URL_A, "PUBLISHED"), item(URL_B, "RESOLVING")])).toBe(false);
    expect(isFileImportBatchComplete(batch(), [item(URL_A, "PUBLISHED"), item(URL_B, "CAPTURING")])).toBe(false);
    expect(isFileImportBatchComplete(batch(), [item(URL_A, "PUBLISHED"), item(URL_B, "ANALYZING")])).toBe(false);
  });

  it("1: is false immediately when a batch's items haven't been enqueued into queue.items yet at all", () => {
    expect(isFileImportBatchComplete(batch(), [])).toBe(false);
  });

  it("3: is true once every item in the batch reaches a terminal status", () => {
    expect(isFileImportBatchComplete(batch(), [item(URL_A, "PUBLISHED"), item(URL_B, "REJECTED")])).toBe(true);
  });

  it("6: a FAILED item (never persisted) still counts as terminal — harmless, not blocking", () => {
    expect(isFileImportBatchComplete(batch(), [item(URL_A, "PUBLISHED"), item(URL_B, "FAILED")])).toBe(true);
  });

  it("is false for an empty batch (nothing to wait for is never 'complete')", () => {
    expect(isFileImportBatchComplete(batch({ affiliateUrls: [], itemIds: [] }), [])).toBe(false);
  });

  it("ignores queue items that don't belong to this batch", () => {
    const unrelated = item("https://s.shopee.com.my/unrelated", "PENDING");

    expect(isFileImportBatchComplete(batch(), [item(URL_A, "PUBLISHED"), item(URL_B, "REJECTED"), unrelated])).toBe(true);
  });
});

describe("selectBatchReadyForReconciliation", () => {
  it("1: does not select anything when no batch is pending (Process just clicked, batch not yet tracked)", () => {
    expect(selectBatchReadyForReconciliation(null, null, [])).toBeNull();
  });

  it("2: does not select a pending batch that is still WORKING/WAITING", () => {
    const pending = batch();

    expect(selectBatchReadyForReconciliation(pending, null, [item(URL_A, "PUBLISHED"), item(URL_B, "PENDING")])).toBeNull();
  });

  it("3: selects the batch exactly once it completes", () => {
    const pending = batch();
    const queueItems = [item(URL_A, "PUBLISHED"), item(URL_B, "REJECTED")];

    expect(selectBatchReadyForReconciliation(pending, null, queueItems)).toEqual(pending);
  });

  it("4: does not re-select the SAME batch id a second time once it has already been reconciled (rerender/state-change repeat)", () => {
    const pending = batch();
    const queueItems = [item(URL_A, "PUBLISHED"), item(URL_B, "REJECTED")];

    // Simulates: reconciliation already fired for "batch-1" (lastReconciledBatchId
    // now equals pending.id) — a further re-render with the same/still-complete
    // queue state must not select it again.
    expect(selectBatchReadyForReconciliation(pending, "batch-1", queueItems)).toBeNull();
  });

  it("5: only this batch's own itemIds are ever returned for reconciliation — an unrelated pending paste-mode item never leaks in", () => {
    const pending = batch({ id: "batch-2", affiliateUrls: [URL_A], itemIds: ["999"] });
    const queueItems = [item(URL_A, "PUBLISHED"), item("https://s.shopee.com.my/pasted-elsewhere", "PUBLISHED")];

    const selected = selectBatchReadyForReconciliation(pending, null, queueItems);

    expect(selected?.itemIds).toEqual(["999"]);
  });

  it("6: a batch item that FAILED (never persisted a product) is still treated as complete — the batch is selected, reconciliation for it is harmless downstream", () => {
    const pending = batch();
    const queueItems = [item(URL_A, "PUBLISHED"), item(URL_B, "FAILED")];

    expect(selectBatchReadyForReconciliation(pending, null, queueItems)).toEqual(pending);
  });

  it("7: a null pending batch (paste-only mode never tracks one) never selects anything, regardless of queue state", () => {
    const queueItems = [item(URL_A, "PUBLISHED"), item(URL_B, "REJECTED")];

    expect(selectBatchReadyForReconciliation(null, null, queueItems)).toBeNull();
  });
});
