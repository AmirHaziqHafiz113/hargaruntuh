"use client";

/**
 * Shopee Bulk Intake — FILE IMPORT (task Part B). Sits directly underneath
 * the existing paste-textarea in ShopeeQueuePanel.tsx as an "OR" alternative
 * input method — it converges into the EXACT SAME existing queue
 * (`processImportedRows`, passed in as a prop) that the paste flow's own
 * `processLinks` shares an engine with (same runLoop/processOneItem/retry/
 * capture/analysis/publication — see shopee-queue-controller.ts). This
 * component owns only: file selection/validation, calling the pure parser
 * (import-file-parser.ts) for a PREVIEW, and — once the admin explicitly
 * clicks "Process N Products" — handing the parsed ROW OBJECTS (not
 * collapsed URL text) to the queue, so each row's own Product-Link-derived
 * expectedShopId/expectedItemId survives into its queue item (file-import
 * identity hardening: a file-imported item's capture session must be
 * verified against the identity the FILE already knows, not only whatever
 * the server's own per-request redirect resolution comes up with). Nothing
 * here talks to Chrome capture, Tavily, DeepSeek, or DealJudge; that all
 * remains entirely inside the existing queue this component merely feeds.
 */

import { useEffect, useRef, useState } from "react";

import { selectBatchReadyForReconciliation, type TrackedFileImportBatch } from "@/lib/admin/shopee/file-import-batch-tracking";
import { parseShopeeImportFile, type ShopeeImportParseResult } from "@/lib/admin/shopee/import-file-parser";
import { reconcileCategoriesForShopeeBatch } from "@/lib/admin/shopee/targeted-category-reconciliation";

import { MAX_QUEUE_ITEMS, type ParsedQueueRows, type ShopeeQueueItem, type ShopeeQueueSourceRow } from "./shopee-queue-controller";

const ACCEPTED_EXTENSIONS = [".csv", ".json", ".txt"];
const MAX_FILE_SIZE_BYTES = 5 * 1024 * 1024;

interface ShopeeFileImportPanelProps {
  processImportedRows: (rows: ShopeeQueueSourceRow[]) => Promise<ParsedQueueRows>;
  processing: boolean;
  /** The existing queue's own live items — read-only here, used ONLY to detect when a file-imported batch has finished processing (see file-import-batch-tracking.ts). Never written to. */
  queueItems: ShopeeQueueItem[];
}

/** A short, locally-unique id for one file-import batch — never persisted, never sent anywhere; exists only to guard against reconciling the same completed batch twice (see file-import-batch-tracking.ts's own doc). */
function generateBatchId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `file-import-batch-${Date.now()}`;
}

function fileExtension(fileName: string): string {
  const dotIndex = fileName.lastIndexOf(".");

  return dotIndex === -1 ? "" : fileName.slice(dotIndex).toLowerCase();
}

/** Safety validation (task section 11) — checked BEFORE the file is even read, so an obviously-wrong upload never reaches the parser at all. */
function validateFile(file: File): string | null {
  if (!ACCEPTED_EXTENSIONS.includes(fileExtension(file.name))) {
    return "Unsupported file type. Please upload a .csv, .json, or .txt file.";
  }

  if (file.size === 0) {
    return "That file is empty.";
  }

  if (file.size > MAX_FILE_SIZE_BYTES) {
    return "That file is too large (max 5MB).";
  }

  return null;
}

export function ShopeeFileImportPanel({ processImportedRows, processing, queueItems }: ShopeeFileImportPanelProps) {
  const [fileName, setFileName] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [result, setResult] = useState<ShopeeImportParseResult | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isReading, setIsReading] = useState(false);
  const [confirmation, setConfirmation] = useState<string | null>(null);
  // Timing fix: category reconciliation must wait for this batch's own
  // queue items to finish processing/persisting — never fired immediately
  // after processLinks() merely ENQUEUES them. See
  // file-import-batch-tracking.ts's own doc for the full root-cause.
  const [pendingReconciliationBatch, setPendingReconciliationBatch] = useState<TrackedFileImportBatch | null>(null);
  // Guards against firing reconciliation twice for the same batch across
  // re-renders/queue-state changes after it has already completed — a ref
  // (not state) so it survives without itself triggering a re-render, and
  // is never reset just because React re-renders this component.
  const lastReconciledBatchIdRef = useRef<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Runs on every queue-state change (the same state the UI already
  // subscribes to via useSyncExternalStore in useShopeeQueue.ts) — never a
  // new poll, never a timer, just reacting to state Cheapskit already
  // tracks. Fires reconciliation EXACTLY ONCE per batch: the moment
  // selectBatchReadyForReconciliation confirms completion, it marks
  // lastReconciledBatchIdRef and clears pendingReconciliationBatch
  // synchronously within this same effect run, so no subsequent re-render
  // (queue.items changing again for an unrelated reason, or React
  // re-rendering without any real state change) can select it again.
  useEffect(() => {
    const ready = selectBatchReadyForReconciliation(
      pendingReconciliationBatch,
      lastReconciledBatchIdRef.current,
      queueItems.map((item) => ({ affiliateUrl: item.affiliateUrl, status: item.status }))
    );

    if (!ready) {
      return;
    }

    lastReconciledBatchIdRef.current = ready.id;
    setPendingReconciliationBatch(null);

    if (ready.itemIds.length > 0) {
      void reconcileCategoriesForShopeeBatch(ready.itemIds);
    }
  }, [pendingReconciliationBatch, queueItems]);

  async function handleFile(file: File): Promise<void> {
    setFileName(file.name);
    setFileError(null);
    setResult(null);
    setConfirmation(null);

    const validationError = validateFile(file);

    if (validationError) {
      setFileError(validationError);

      return;
    }

    setIsReading(true);

    try {
      const content = await file.text();
      const parsed = parseShopeeImportFile(content, file.name);

      if (parsed.fatalError) {
        setFileError(parsed.fatalError);

        return;
      }

      if (parsed.rows.length === 0) {
        setFileError("No valid Shopee links were found in this file.");

        return;
      }

      setResult(parsed);
    } catch {
      setFileError("Could not read this file.");
    } finally {
      setIsReading(false);
    }
  }

  function handleInputChange(event: React.ChangeEvent<HTMLInputElement>): void {
    const file = event.target.files?.[0];

    if (file) {
      void handleFile(file);
    }
  }

  function handleDrop(event: React.DragEvent<HTMLDivElement>): void {
    event.preventDefault();
    setIsDragging(false);

    const file = event.dataTransfer.files[0];

    if (file) {
      void handleFile(file);
    }
  }

  async function handleProcess(): Promise<void> {
    if (!result) {
      return;
    }

    // ONE object per row, straight from the parser's own output — never
    // split into a URLs array plus a separate identity array (task section
    // 6's own audit concern: this is exactly what "stop losing the row
    // identity metadata" means). Each row's affiliateUrl is the Offer Link
    // (the CTA, used for processing/storage, byte-for-byte); shopId/itemId
    // (only ever set as a pair — see import-file-parser.ts's resolveRow)
    // are identity EVIDENCE, carried alongside, never instead of it.
    const sourceRows: ShopeeQueueSourceRow[] = result.rows.map((row) => ({
      affiliateUrl: row.affiliateUrl,
      ...(row.shopId && row.itemId ? { expectedShopId: row.shopId, expectedItemId: row.itemId } : {}),
      ...(row.productUrl ? { sourceProductUrl: row.productUrl } : {}),
      ...(row.itemName ? { importedItemName: row.itemName } : {}),
    }));

    const parsed = await processImportedRows(sourceRows);

    // Targeted, batch-scoped category reconciliation (task section 8) — is
    // NOT fired here. `processImportedRows` only enqueued these items; the
    // queue's own async run loop hasn't persisted anything yet at this
    // point. This batch is tracked instead, and the useEffect above fires
    // reconciliation once every one of these SAME rows (scoped to exactly
    // what the queue actually accepted — `parsed.rows`, already deduped and
    // truncated to the existing limit) reaches a terminal status. Uses the
    // SAME preserved itemIds the final queue items themselves carry —
    // never re-derived from the original (pre-dedup/truncation) file rows.
    const affiliateUrls = parsed.rows.map((row) => row.affiliateUrl);
    const itemIds = parsed.rows.map((row) => row.expectedItemId).filter((id): id is string => Boolean(id));

    if (affiliateUrls.length > 0 && itemIds.length > 0) {
      setPendingReconciliationBatch({ id: generateBatchId(), affiliateUrls, itemIds });
    }

    setConfirmation(
      parsed.truncated
        ? `${affiliateUrls.length} products queued — this file contained more than the ${MAX_QUEUE_ITEMS}-item queue limit, so only the first ${MAX_QUEUE_ITEMS} were queued.`
        : `${affiliateUrls.length} products queued.`
    );
    setResult(null);
    setFileName(null);

    if (inputRef.current) {
      inputRef.current.value = "";
    }
  }

  function handleClear(): void {
    setFileName(null);
    setFileError(null);
    setResult(null);
    setConfirmation(null);

    if (inputRef.current) {
      inputRef.current.value = "";
    }
  }

  const willExceedQueueLimit = result !== null && result.rows.length > MAX_QUEUE_ITEMS;
  const previewRows = result?.rows.slice(0, 5) ?? [];

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-3">
        <div className="h-px flex-1 bg-line" />
        <span className="text-xs font-semibold uppercase tracking-wide text-ink-400">OR</span>
        <div className="h-px flex-1 bg-line" />
      </div>

      <div
        onDragOver={(event) => {
          event.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={handleDrop}
        className={`rounded-lg border-2 border-dashed p-5 text-center transition-colors ${
          isDragging ? "border-brand-500 bg-brand-50" : "border-line bg-canvas"
        }`}
      >
        <p className="text-sm text-ink-700">Drop Shopee export file here</p>
        <p className="mt-1 text-xs text-ink-500">.csv, .json, or .txt — one file at a time</p>

        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          disabled={processing || isReading}
          className="mt-3 inline-flex h-9 items-center justify-center rounded-lg border border-line px-4 text-sm font-semibold text-ink-700 hover:bg-surface disabled:opacity-50"
        >
          {isReading ? "Reading file…" : "Browse File"}
        </button>

        <input
          ref={inputRef}
          type="file"
          accept={ACCEPTED_EXTENSIONS.join(",")}
          onChange={handleInputChange}
          disabled={processing || isReading}
          className="hidden"
        />

        {fileName ? <p className="mt-2 truncate text-xs text-ink-500">{fileName}</p> : null}
      </div>

      {fileError ? <p className="text-sm text-danger-600">{fileError}</p> : null}
      {confirmation ? <p className="text-sm text-save-700">{confirmation}</p> : null}

      {result ? (
        <div className="space-y-3 rounded-lg border border-line bg-surface p-4">
          <dl className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
            <div>
              <dt className="text-ink-500">Detected products</dt>
              <dd className="text-lg font-semibold tabular-nums text-ink-900">{result.detected}</dd>
            </div>
            <div>
              <dt className="text-ink-500">Valid Shopee links</dt>
              <dd className="text-lg font-semibold tabular-nums text-save-700">{result.validLinks}</dd>
            </div>
            <div>
              <dt className="text-ink-500">Duplicates removed</dt>
              <dd className="text-lg font-semibold tabular-nums text-ink-900">{result.duplicatesRemoved}</dd>
            </div>
            <div>
              <dt className="text-ink-500">Invalid rows</dt>
              <dd className="text-lg font-semibold tabular-nums text-ink-900">{result.invalidRows}</dd>
            </div>
          </dl>

          {previewRows.length > 0 ? (
            <div className="rounded-lg border border-line/60 p-3">
              <p className="text-xs font-semibold text-ink-900">Preview</p>
              <ul className="mt-1 space-y-0.5 text-xs text-ink-700">
                {previewRows.map((row, index) => (
                  <li key={`${row.affiliateUrl}-${index}`} className="truncate">
                    {row.itemName ?? row.affiliateUrl}
                    {row.price !== undefined ? ` — RM${row.price.toFixed(2)} (file value, not yet verified)` : ""}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {willExceedQueueLimit ? (
            <p className="text-xs text-amber-700">
              This file has {result.rows.length} valid products — only the first {MAX_QUEUE_ITEMS} will be processed now (existing queue limit). Import
              the rest in a later batch.
            </p>
          ) : null}

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleProcess()}
              disabled={processing}
              className="inline-flex h-9 items-center justify-center rounded-lg bg-brand-500 px-4 text-sm font-semibold text-white hover:bg-brand-600 disabled:opacity-50"
            >
              Process {Math.min(result.rows.length, MAX_QUEUE_ITEMS)} Product{Math.min(result.rows.length, MAX_QUEUE_ITEMS) === 1 ? "" : "s"}
            </button>
            <button
              type="button"
              onClick={handleClear}
              className="inline-flex h-9 items-center justify-center rounded-lg border border-line px-4 text-sm font-semibold text-ink-700 hover:bg-canvas"
            >
              Cancel
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
