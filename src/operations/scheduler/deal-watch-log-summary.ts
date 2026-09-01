/**
 * Pure, safe-to-log formatting for the deal-watcher scheduler pass (task
 * item 7: "concise structured logs per target... Do not log one message
 * per extracted HTML element"). No database, no network — mirrors
 * log-summary.ts's own "pure formatter, caller logs it" split.
 *
 * One line per TARGET (formatDealWatchTargetLogLine) plus one aggregate
 * line per TICK (formatDealWatchTickSummaryLine) — never per-link,
 * per-price, or any other sub-page-level detail. Never logs raw HTML,
 * a stack trace, or source configuration/credentials.
 */

import type { DealWatchTickSummary } from "./run-due-deal-watch-pages";

export interface DealWatchTargetLogInput {
  sourceSlug: string;
  watchUrl: string;
  status: "unchanged" | "baseline" | "changed" | "error";
  /** New product links registered this check — a baseline's own productCount, or a changed check's newProductUrls.length. Always 0 for unchanged/error. */
  linksAdded: number;
  candidatesInspected: number;
  candidatesFilteredOut: number;
  handedOff: number;
  durationMs: number;
  /** Set only for status === "error" — safeFetchText's own short reason vocabulary (e.g. "timeout", "network_error") or "snapshot_lookup_failed"/"unexpected_error" — never a raw error message/stack. */
  failureReason?: string;
}

export function formatDealWatchTargetLogLine(input: DealWatchTargetLogInput): string {
  const base =
    `[watcher] source=${input.sourceSlug} url=${input.watchUrl} status=${input.status} ` +
    `linksAdded=${input.linksAdded} candidatesInspected=${input.candidatesInspected} ` +
    `candidatesFilteredOut=${input.candidatesFilteredOut} handedOff=${input.handedOff} durationMs=${input.durationMs}`;

  return input.failureReason ? `${base} reason=${input.failureReason}` : base;
}

export function formatDealWatchStartLogLine(sourceSlug: string, watchUrl: string): string {
  return `[watcher] start source=${sourceSlug} url=${watchUrl}`;
}

export function formatDealWatchTickSummaryLine(summary: DealWatchTickSummary): string {
  return (
    `Cheapskit deal watcher: checked=${summary.checked} unchanged=${summary.unchanged} ` +
    `baselined=${summary.baselined} changed=${summary.changed} errors=${summary.errors} ` +
    `candidatesInspected=${summary.candidatesInspected} candidatesFilteredOut=${summary.candidatesFilteredOut} ` +
    `handedOff=${summary.handedOff}`
  );
}
