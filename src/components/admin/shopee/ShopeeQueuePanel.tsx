"use client";

/**
 * Bulk Shopee affiliate-link queue UI (task Part A). Sits ALONGSIDE the
 * existing single-link ShopeeIntakeForm, never replaces it — reuses the
 * exact same pipeline through useShopeeQueue.ts, which is the only place
 * any decision logic lives; this component is display + input only.
 */

import { useState } from "react";

import { Badge, type BadgeTone } from "@/components/ui/Badge";
import { formatPrice } from "@/lib/format";

import { MAX_QUEUE_ITEMS, useShopeeQueue, type ShopeeQueueItem, type ShopeeQueueItemStatus } from "./useShopeeQueue";

const STATUS_LABEL: Record<ShopeeQueueItemStatus, string> = {
  PENDING: "Pending",
  RESOLVING: "Resolving…",
  CAPTURING: "Capturing Shopee price…",
  ANALYZING: "Judging deal…",
  PUBLISHED: "Published",
  REJECTED: "Rejected",
  FAILED: "Failed",
  LOGIN_REQUIRED: "Needs attention",
  DUPLICATE: "Duplicate",
};

const STATUS_TONE: Record<ShopeeQueueItemStatus, BadgeTone> = {
  PENDING: "neutral",
  RESOLVING: "info",
  CAPTURING: "info",
  ANALYZING: "info",
  PUBLISHED: "save",
  REJECTED: "warn",
  FAILED: "danger",
  LOGIN_REQUIRED: "danger",
  DUPLICATE: "neutral",
};

/** Short, safe display for a long affiliate link — host + a truncated path, never the full tracking query string sprawled across the table. */
function shortLinkDisplay(affiliateUrl: string): string {
  try {
    const url = new URL(affiliateUrl);
    const path = url.pathname.length > 24 ? `${url.pathname.slice(0, 24)}…` : url.pathname;

    return `${url.hostname}${path}`;
  } catch {
    return affiliateUrl.length > 40 ? `${affiliateUrl.slice(0, 40)}…` : affiliateUrl;
  }
}

function summarize(items: ShopeeQueueItem[]) {
  const counts: Record<ShopeeQueueItemStatus, number> = {
    PENDING: 0,
    RESOLVING: 0,
    CAPTURING: 0,
    ANALYZING: 0,
    PUBLISHED: 0,
    REJECTED: 0,
    FAILED: 0,
    LOGIN_REQUIRED: 0,
    DUPLICATE: 0,
  };

  for (const item of items) {
    counts[item.status] += 1;
  }

  const processing = counts.RESOLVING + counts.CAPTURING + counts.ANALYZING;

  return { total: items.length, pending: counts.PENDING, processing, ...counts };
}

export function ShopeeQueuePanel() {
  const queue = useShopeeQueue();
  const [rawInput, setRawInput] = useState("");
  const [inputNotice, setInputNotice] = useState<string | null>(null);
  const summary = summarize(queue.items);
  const currentItem = queue.items.find((item) => item.id === queue.currentItemId) ?? null;

  function handleProcessQueue() {
    const parsed = queue.enqueue(rawInput);

    const notices: string[] = [];

    if (parsed.duplicatesRemoved > 0) {
      notices.push(`${parsed.duplicatesRemoved} duplicate link${parsed.duplicatesRemoved === 1 ? "" : "s"} removed`);
    }

    if (parsed.truncated) {
      notices.push(`Only the first ${MAX_QUEUE_ITEMS} links were queued (limit reached)`);
    }

    setInputNotice(notices.length > 0 ? notices.join(" · ") : null);
    setRawInput("");

    if (parsed.urls.length > 0) {
      queue.start();
    }
  }

  return (
    <div className="space-y-6 rounded-xl border border-line bg-surface p-5">
      <div>
        <h2 className="text-sm font-semibold text-ink-900">Bulk Queue</h2>
        <p className="mt-1 text-xs text-ink-500">
          Paste one Shopee affiliate link per line (up to {MAX_QUEUE_ITEMS}). Cheapskit processes them one at a time,
          reusing the exact same analysis as the single-link form above. Queue progress lives only in this page — it is
          lost if you navigate away or reload mid-batch.
        </p>
      </div>

      <div className="space-y-2">
        <textarea
          value={rawInput}
          onChange={(event) => setRawInput(event.target.value)}
          placeholder={"https://s.shopee.com.my/...\nhttps://s.shopee.com.my/...\nhttps://s.shopee.com.my/..."}
          rows={6}
          disabled={queue.processing}
          className="w-full rounded-lg border border-line bg-canvas p-3 font-mono text-xs text-ink-900 placeholder:text-ink-400 focus:border-brand-500 focus:outline-none disabled:opacity-60"
        />

        {inputNotice ? <p className="text-xs text-ink-500">{inputNotice}</p> : null}

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleProcessQueue}
            disabled={queue.processing || rawInput.trim().length === 0}
            className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            Process Queue
          </button>

          {queue.processing && !queue.paused ? (
            <button
              type="button"
              onClick={queue.pause}
              className="rounded-lg border border-line px-4 py-2 text-sm font-semibold text-ink-700 hover:bg-canvas"
            >
              Pause Queue
            </button>
          ) : null}

          {queue.paused ? (
            <button
              type="button"
              onClick={queue.resume}
              className="rounded-lg border border-line px-4 py-2 text-sm font-semibold text-ink-700 hover:bg-canvas"
            >
              Resume
            </button>
          ) : null}

          {queue.items.length > 0 && !queue.processing ? (
            <button
              type="button"
              onClick={queue.reset}
              className="rounded-lg border border-line px-4 py-2 text-sm font-semibold text-ink-500 hover:bg-canvas"
            >
              Clear
            </button>
          ) : null}
        </div>
      </div>

      {queue.items.length > 0 ? (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            <SummaryStat label="Total" value={summary.total} />
            <SummaryStat label="Pending" value={summary.pending} />
            <SummaryStat label="Processing" value={summary.processing} />
            <SummaryStat label="Published" value={summary.PUBLISHED} tone="save" />
            <SummaryStat label="Rejected" value={summary.REJECTED} tone="warn" />
            <SummaryStat label="Failed" value={summary.FAILED + summary.LOGIN_REQUIRED} tone="danger" />
          </div>

          {currentItem ? (
            <div className="rounded-lg border border-line bg-canvas p-3 text-xs">
              <p className="font-semibold text-ink-900">
                Processing {queue.items.filter((i) => i.status !== "PENDING").length} / {summary.total}
              </p>
              <p className="mt-1 text-ink-700">{currentItem.title ?? shortLinkDisplay(currentItem.affiliateUrl)}</p>
              <p className="mt-1 text-ink-500">{STATUS_LABEL[currentItem.status]}</p>
            </div>
          ) : null}

          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] text-left text-sm">
              <thead>
                <tr className="border-b border-line text-xs text-ink-500">
                  <th scope="col" className="py-2 pr-4 font-medium">Product</th>
                  <th scope="col" className="py-2 pr-4 font-medium">Link</th>
                  <th scope="col" className="py-2 pr-4 font-medium">Status</th>
                  <th scope="col" className="py-2 pr-4 font-medium">Price</th>
                  <th scope="col" className="py-2 pr-4 font-medium">Verdict</th>
                  <th scope="col" className="py-2 pr-4 font-medium">Note</th>
                </tr>
              </thead>
              <tbody>
                {queue.items.map((item) => (
                  <tr key={item.id} className="border-b border-line/60 text-xs">
                    <td className="py-2 pr-4 text-ink-900">{item.title ?? "—"}</td>
                    <td className="py-2 pr-4 font-mono text-ink-500">{shortLinkDisplay(item.affiliateUrl)}</td>
                    <td className="py-2 pr-4">
                      <Badge tone={STATUS_TONE[item.status]}>{STATUS_LABEL[item.status]}</Badge>
                    </td>
                    <td className="py-2 pr-4 tabular-nums text-ink-700">
                      {item.currentPrice !== undefined ? formatPrice(item.currentPrice) : "—"}
                    </td>
                    <td className="py-2 pr-4 text-ink-700">
                      {item.verdict ? `${item.verdict}${item.score !== undefined ? ` — ${item.score}/100` : ""}` : "—"}
                    </td>
                    <td className="py-2 pr-4 text-ink-500">
                      {item.status === "DUPLICATE"
                        ? "Same product as an earlier link in this batch"
                        : item.retryCount > 0
                          ? `Retried ${item.retryCount}x${item.error ? ` — ${item.error}` : ""}`
                          : (item.error ?? "—")}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : null}
    </div>
  );
}

function SummaryStat({ label, value, tone }: { label: string; value: number; tone?: BadgeTone }) {
  return (
    <div className="rounded-lg border border-line bg-canvas p-3">
      <p className="text-xs text-ink-500">{label}</p>
      <p className={`mt-1 text-lg font-bold tabular-nums ${tone === "save" ? "text-save-600" : tone === "warn" ? "text-warn-600" : tone === "danger" ? "text-danger-600" : "text-ink-900"}`}>
        {value}
      </p>
    </div>
  );
}
