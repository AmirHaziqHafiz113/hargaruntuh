"use client";

/**
 * Shopee Bulk Intake — the PRIMARY Shopee admin workflow (task: "make bulk
 * intake the primary Shopee UI," "extremely simple: paste links -> process
 * -> Cheapskit grabs them all -> done"). One textarea, one button, current
 * progress, results. All actual decision/control logic lives in
 * useShopeeQueue.ts / shopee-queue-controller.ts — this component only
 * translates that state into the simplified user-facing vocabulary (task
 * section 3: WAITING/WORKING/DONE/SKIPPED/FAILED) and renders it.
 */

import { useMemo, useState } from "react";

import { Badge, type BadgeTone } from "@/components/ui/Badge";
import { formatPrice } from "@/lib/format";

import { ShopeeFileImportPanel } from "./ShopeeFileImportPanel";
import { parseQueueInput, useShopeeQueue } from "./useShopeeQueue";
import type { ShopeeQueueItem, ShopeeQueueItemStatus } from "./useShopeeQueue";

type UserFacingStatus = "WAITING" | "WORKING" | "DONE" | "SKIPPED" | "FAILED";

/** Hides internal engineering states from the primary UI (task section 3) — RESOLVING/CAPTURING/ANALYZING all just read as WORKING to the user. */
const USER_STATUS: Record<ShopeeQueueItemStatus, UserFacingStatus> = {
  PENDING: "WAITING",
  RESOLVING: "WORKING",
  CAPTURING: "WORKING",
  ANALYZING: "WORKING",
  PUBLISHED: "DONE",
  REJECTED: "SKIPPED",
  DUPLICATE: "SKIPPED",
  FAILED: "FAILED",
  LOGIN_REQUIRED: "FAILED",
};

const USER_STATUS_TONE: Record<UserFacingStatus, BadgeTone> = {
  WAITING: "neutral",
  WORKING: "info",
  DONE: "save",
  SKIPPED: "neutral",
  FAILED: "danger",
};

/** The single current-phase line shown while an item is WORKING (task: "Opening Shopee... / Reading live product... / Comparing Malaysia prices... / Judging deal..."). */
const PHASE_TEXT: Partial<Record<ShopeeQueueItemStatus, string>> = {
  RESOLVING: "Opening Shopee…",
  CAPTURING: "Reading live product…",
  ANALYZING: "Comparing Malaysia prices & judging deal…",
};

const RETRYABLE_STATUSES: ShopeeQueueItemStatus[] = ["FAILED", "LOGIN_REQUIRED"];

function isTerminal(status: ShopeeQueueItemStatus): boolean {
  return status !== "PENDING" && status !== "RESOLVING" && status !== "CAPTURING" && status !== "ANALYZING";
}

function verdictLabel(item: ShopeeQueueItem): string {
  if (item.status === "DUPLICATE") {
    return "Duplicate of an earlier link";
  }

  if (!item.verdict) {
    return "—";
  }

  return item.verdict.replaceAll("_", " ");
}

interface CompletionSummary {
  total: number;
  published: number;
  rejected: number;
  failed: number;
}

function summarize(items: ShopeeQueueItem[]): CompletionSummary {
  return items.reduce(
    (acc, item) => {
      if (item.status === "PUBLISHED") acc.published += 1;
      else if (item.status === "REJECTED" || item.status === "DUPLICATE") acc.rejected += 1;
      else if (item.status === "FAILED" || item.status === "LOGIN_REQUIRED") acc.failed += 1;

      return acc;
    },
    { total: items.length, published: 0, rejected: 0, failed: 0 }
  );
}

export function ShopeeQueuePanel() {
  const queue = useShopeeQueue();
  const [rawInput, setRawInput] = useState("");

  const parsedCount = useMemo(() => parseQueueInput(rawInput).urls.length, [rawInput]);
  const doneCount = queue.items.filter((item) => isTerminal(item.status)).length;
  const allDone = queue.items.length > 0 && !queue.processing && doneCount === queue.items.length;
  const currentItem = queue.items.find((item) => item.id === queue.currentItemId) ?? null;
  const summary = allDone ? summarize(queue.items) : null;

  const checking = queue.extensionStatus === "checking";
  const buttonDisabled = queue.processing || checking || parsedCount === 0;
  const buttonLabel = checking
    ? "Checking extension…"
    : queue.processing
      ? `Processing ${doneCount} / ${queue.items.length}…`
      : parsedCount > 0
        ? `Process ${parsedCount} Link${parsedCount === 1 ? "" : "s"}`
        : "Paste Shopee links to begin";

  async function handleProcess() {
    const parsed = await queue.processLinks(rawInput);

    // Only the INPUT box is cleared — the batch itself (queue.items) stays
    // visible regardless, until the admin explicitly clears it (task
    // section 10: "do not silently clear it").
    if (parsed.urls.length > 0) {
      setRawInput("");
    }
  }

  return (
    <div className="space-y-5 rounded-xl border border-line bg-surface p-5">
      <div className="space-y-2">
        <textarea
          value={rawInput}
          onChange={(event) => setRawInput(event.target.value)}
          placeholder={"https://s.shopee.com.my/...\nhttps://s.shopee.com.my/...\nhttps://s.shopee.com.my/..."}
          rows={6}
          disabled={queue.processing}
          className="w-full rounded-lg border border-line bg-canvas p-3 font-mono text-xs text-ink-900 placeholder:text-ink-400 focus:border-brand-500 focus:outline-none disabled:opacity-60"
        />

        {queue.extensionStatus === "NOT_CONNECTED" ? (
          <p className="rounded-lg bg-danger-50 p-3 text-sm font-medium text-danger-700">
            Cheapskit browser extension is not connected. Reload the extension and refresh this page.
          </p>
        ) : null}

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleProcess()}
            disabled={buttonDisabled}
            className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {buttonLabel}
          </button>

          {queue.processing && !queue.paused ? (
            <button
              type="button"
              onClick={queue.pause}
              className="rounded-lg border border-line px-3 py-2 text-xs font-semibold text-ink-500 hover:bg-canvas"
            >
              Pause
            </button>
          ) : null}

          {queue.paused ? (
            <button
              type="button"
              onClick={queue.resume}
              className="rounded-lg border border-line px-3 py-2 text-xs font-semibold text-ink-700 hover:bg-canvas"
            >
              Resume
            </button>
          ) : null}

          {queue.items.length > 0 && !queue.processing ? (
            <button
              type="button"
              onClick={queue.reset}
              className="rounded-lg border border-line px-3 py-2 text-xs font-semibold text-ink-400 hover:bg-canvas"
            >
              Clear
            </button>
          ) : null}
        </div>
      </div>

      <ShopeeFileImportPanel processImportedRows={queue.processImportedRows} processing={queue.processing} queueItems={queue.items} />

      {currentItem ? (
        <div className="rounded-lg border border-line bg-canvas p-3 text-sm">
          <p className="font-semibold text-ink-900">
            Working on {doneCount + 1} of {queue.items.length}
          </p>
          <p className="mt-1 text-ink-700">{currentItem.title ?? "Loading product…"}</p>
          <p className="mt-1 text-xs text-ink-500">{PHASE_TEXT[currentItem.status] ?? "Working…"}</p>
        </div>
      ) : null}

      {summary ? (
        <div className="rounded-lg border border-line bg-canvas p-3 text-sm">
          <p className="font-semibold text-ink-900">Completed</p>
          <p className="mt-1 text-ink-700">
            {summary.total} link{summary.total === 1 ? "" : "s"} processed — {summary.published} published,{" "}
            {summary.rejected} rejected, {summary.failed} failed
          </p>
        </div>
      ) : null}

      {queue.items.length > 0 ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead>
              <tr className="border-b border-line text-xs text-ink-500">
                <th scope="col" className="py-2 pr-4 font-medium">Product</th>
                <th scope="col" className="py-2 pr-4 font-medium">Status</th>
                <th scope="col" className="py-2 pr-4 font-medium">Shopee Price</th>
                <th scope="col" className="py-2 pr-4 font-medium">Verdict</th>
                <th scope="col" className="py-2 pr-4 font-medium">Score</th>
                <th scope="col" className="py-2 pr-4 font-medium" />
              </tr>
            </thead>
            <tbody>
              {queue.items.map((item) => {
                const userStatus = USER_STATUS[item.status];

                return (
                  <tr key={item.id} className="border-b border-line/60 text-xs">
                    <td className="py-2 pr-4 text-ink-900">{item.title ?? "—"}</td>
                    <td className="py-2 pr-4">
                      <Badge tone={USER_STATUS_TONE[userStatus]}>{userStatus}</Badge>
                    </td>
                    <td className="py-2 pr-4 tabular-nums text-ink-700">
                      {item.currentPrice !== undefined ? formatPrice(item.currentPrice) : "—"}
                    </td>
                    <td className="py-2 pr-4 text-ink-700">{verdictLabel(item)}</td>
                    <td className="py-2 pr-4 tabular-nums text-ink-700">{item.score ?? "—"}</td>
                    <td className="py-2 pr-4">
                      {RETRYABLE_STATUSES.includes(item.status) ? (
                        <button
                          type="button"
                          onClick={() => queue.retryItem(item.id)}
                          disabled={queue.processing}
                          className="rounded-md border border-line px-2 py-1 text-xs font-semibold text-brand-600 hover:bg-canvas disabled:opacity-50"
                        >
                          Retry
                        </button>
                      ) : null}
                      {item.error ? <p className="mt-1 max-w-xs text-[11px] text-ink-400">{item.error}</p> : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}
