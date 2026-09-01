"use client";

import { useActionState } from "react";

import { addWatchUrlFromDiagnosticAction } from "@/lib/admin/retailers/watch-url-actions";
import { IDLE_ADD_WATCH_URL_STATE } from "@/lib/admin/retailers/watch-url-types";
import type { WebCrawlSourceOption } from "@/lib/admin/retailers/discovery-queries";
import { inspectWatchPageAction } from "@/lib/admin/watcher/diagnostic-actions";
import { IDLE_WATCH_PAGE_DIAGNOSTIC_STATE } from "@/lib/admin/watcher/diagnostic-types";
import type { WatchPageDiagnosticResult } from "@/watcher/inspect-watch-page";

const CLASSIFICATION_LABEL: Record<string, string> = {
  STATIC_PRODUCT_HTML: "Static Product HTML",
  EMBEDDED_PRODUCT_STATE: "Embedded Product State",
  LIKELY_CLIENT_RENDERED: "Likely Client-Rendered",
  NO_PRODUCT_COLLECTION: "No Product Collection",
};

function formatBytes(bytes: number): string {
  return bytes >= 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${bytes} B`;
}

/**
 * Reads NOTHING from the database and writes NOTHING — a pure client
 * wrapper around inspectWatchPageAction's own typed, ephemeral result. No
 * discovered_pages row is ever read or written by this panel; the "Watch
 * target qualification" it displays is diagnostic display only and never
 * flips a real target's status.
 */
export function WatchPageDiagnosticPanel() {
  const [state, formAction, isPending] = useActionState(inspectWatchPageAction, IDLE_WATCH_PAGE_DIAGNOSTIC_STATE);

  return (
    <div className="space-y-4 rounded-xl border border-line bg-surface p-4">
      <div>
        <h2 className="text-sm font-semibold text-ink-900">Inspect Watch Page</h2>
        <p className="text-xs text-ink-500">
          Fetches one page and reports what the watcher&apos;s existing extraction sees — nothing is saved, and no watch
          target&apos;s status is changed.
        </p>
      </div>

      <form action={formAction} className="flex flex-wrap items-center gap-2">
        <input
          type="url"
          name="url"
          required
          placeholder="https://www.senheng.com.my/hot-deals/"
          className="h-9 min-w-[320px] flex-1 rounded-lg border border-line px-3 text-sm"
        />
        <button
          type="submit"
          disabled={isPending}
          className="inline-flex h-9 items-center justify-center rounded-lg bg-brand-500 px-4 text-sm font-semibold text-white hover:bg-brand-600 disabled:opacity-50"
        >
          {isPending ? "Inspecting..." : "Inspect Page"}
        </button>
      </form>

      {state.status === "error" ? <p className="text-sm text-danger-600">{state.message}</p> : null}

      {state.status === "ok" ? (
        <>
          <WatchPageDiagnosticReport result={state.result} />
          {state.result.status === "ok" && state.result.qualification.watchable ? (
            <AddToWatcherSection url={state.result.finalUrl} sources={state.watchTargetSources} />
          ) : null}
        </>
      ) : null}
    </div>
  );
}

/**
 * Shown only when the diagnostic's own result is Qualification = Watchable
 * (task item 7). Delegates straight to registerWatchUrl via
 * addWatchUrlFromDiagnosticAction — no separate verification logic here, the
 * click below re-runs the SAME real pipeline this diagnostic just did.
 */
function AddToWatcherSection({ url, sources }: { url: string; sources: WebCrawlSourceOption[] }) {
  const [state, formAction, isPending] = useActionState(addWatchUrlFromDiagnosticAction, IDLE_ADD_WATCH_URL_STATE);

  if (sources.length === 0) {
    return (
      <p className="text-xs text-ink-400">
        No active website source found for this domain — add it as a source first, then Add to Watcher.
      </p>
    );
  }

  return (
    <form action={formAction} className="flex flex-wrap items-center gap-2 rounded-lg border border-line/60 p-3">
      <input type="hidden" name="url" value={url} />
      <label className="text-xs text-ink-500" htmlFor="watch-target-source">
        Add to Watcher for
      </label>
      <select
        id="watch-target-source"
        name="sourceId"
        defaultValue={sources[0]?.sourceId}
        className="h-8 rounded-lg border border-line px-2 text-xs"
      >
        {sources.map((source) => (
          <option key={source.sourceId} value={source.sourceId}>
            {source.name}
          </option>
        ))}
      </select>
      <button
        type="submit"
        disabled={isPending}
        className="inline-flex h-8 items-center justify-center rounded-lg bg-brand-500 px-3 text-xs font-semibold text-white hover:bg-brand-600 disabled:opacity-50"
      >
        {isPending ? "Adding..." : "Add to Watcher"}
      </button>

      {state.status === "error" ? <p className="w-full text-xs text-danger-600">{state.message}</p> : null}
      {state.status === "ok" ? (
        <p className="w-full text-xs text-save-700">Watch page added. It will be checked automatically.</p>
      ) : null}
    </form>
  );
}

function WatchPageDiagnosticReport({ result }: { result: WatchPageDiagnosticResult }) {
  if (result.status === "invalid_url") {
    return <p className="text-sm text-danger-600">Invalid URL: {result.reason}</p>;
  }

  if (result.status === "fetch_failed") {
    return (
      <p className="text-sm text-danger-600">
        Fetch failed: {result.reason}
        {result.httpStatus ? ` (HTTP ${result.httpStatus})` : ""}
      </p>
    );
  }

  return (
    <div className="space-y-3 text-sm">
      <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-xs sm:grid-cols-4">
        <div>
          <dt className="text-ink-500">Fetch</dt>
          <dd className="font-semibold text-save-700">OK</dd>
        </div>
        <div>
          <dt className="text-ink-500">Response</dt>
          <dd className="tabular-nums text-ink-900">{formatBytes(result.responseBytes)}</dd>
        </div>
        <div>
          <dt className="text-ink-500">Product links</dt>
          <dd className="tabular-nums text-ink-900">{result.productLinkCount}</dd>
        </div>
        <div>
          <dt className="text-ink-500">Structured signals</dt>
          <dd className="tabular-nums text-ink-900">{result.structuredProductCount}</dd>
        </div>
        <div>
          <dt className="text-ink-500">JSON-LD Products</dt>
          <dd className="tabular-nums text-ink-900">{result.jsonLdProductCount}</dd>
        </div>
        <div>
          <dt className="text-ink-500">JSON-LD ItemLists</dt>
          <dd className="tabular-nums text-ink-900">{result.jsonLdItemListCount}</dd>
        </div>
        <div>
          <dt className="text-ink-500">Total signals</dt>
          <dd className="tabular-nums text-ink-900">{result.totalSignals}</dd>
        </div>
        <div className="col-span-2 sm:col-span-1">
          <dt className="text-ink-500">Final URL</dt>
          <dd className="truncate text-ink-900" title={result.finalUrl}>
            {result.finalUrl}
          </dd>
        </div>
      </dl>

      <div className="rounded-lg border border-line/60 p-3">
        <p className="text-xs font-semibold text-ink-900">
          Watch-target qualification:{" "}
          {result.qualification.watchable ? (
            <span className="text-save-700">Watchable</span>
          ) : (
            <span className="text-danger-600">Not watchable</span>
          )}
        </p>
        <p className="mt-0.5 text-xs text-ink-500">{result.qualification.reason}</p>
      </div>

      <div className="rounded-lg border border-line/60 p-3">
        <p className="text-xs font-semibold text-ink-900">
          Rendering classification: {CLASSIFICATION_LABEL[result.rendering.classification] ?? result.rendering.classification}
        </p>
        <ul className="mt-1 list-disc space-y-0.5 pl-4 text-xs text-ink-500">
          {result.rendering.evidence.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </div>

      <div className="rounded-lg border border-line/60 p-3">
        <p className="text-xs font-semibold text-ink-900">Embedded data audit</p>
        <p className="mt-0.5 text-xs text-ink-500">{result.embeddedDataAudit.note}</p>
      </div>

      {result.signals.length > 0 ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[600px] text-left text-xs">
            <thead>
              <tr className="border-b border-line text-ink-500">
                <th scope="col" className="py-1.5 pr-3 font-medium">Title</th>
                <th scope="col" className="py-1.5 pr-3 text-right font-medium">Price</th>
                <th scope="col" className="py-1.5 pr-3 text-right font-medium">Discount</th>
                <th scope="col" className="py-1.5 font-medium">URL</th>
              </tr>
            </thead>
            <tbody>
              {result.signals.map((signal) => (
                <tr key={signal.url} className="border-b border-line/60 last:border-0">
                  <td className="py-1.5 pr-3 text-ink-900">{signal.title ?? "—"}</td>
                  <td className="py-1.5 pr-3 text-right tabular-nums text-ink-700">{signal.currentPrice ?? "—"}</td>
                  <td className="py-1.5 pr-3 text-right tabular-nums text-ink-500">
                    {signal.discountPercent !== null ? `-${signal.discountPercent}%` : "—"}
                  </td>
                  <td className="max-w-72 truncate py-1.5 text-ink-500" title={signal.url}>
                    {signal.url}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {result.totalSignals > result.signals.length ? (
            <p className="mt-1 text-[11px] text-ink-400">
              Showing first {result.signals.length} of {result.totalSignals} signals.
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
