/**
 * Pure, safe-to-log formatting for the deal-watcher scheduler pass (task
 * item 12: "concise structured logs per target... This should replace
 * ambiguity like: changed linksAdded=0 candidatesInspected=0"). No
 * database, no network — mirrors log-summary.ts's own "pure formatter,
 * caller logs it" split.
 *
 * One line per TARGET (formatDealWatchTargetLogLine) plus one aggregate
 * line per TICK (formatDealWatchTickSummaryLine) — never per-link,
 * per-price, or any other sub-page-level detail. Never logs raw HTML,
 * a stack trace, or source configuration/credentials.
 */

import type { DealWatchTargetOutcome, DealWatchTickSummary } from "./run-due-deal-watch-pages";

export function formatDealWatchTargetLogLine(outcome: DealWatchTargetOutcome): string {
  const base =
    `[watcher] source=${outcome.sourceSlug} url=${outcome.watchUrl} status=${outcome.status} ` +
    `productsSeen=${outcome.productsSeen} productsNew=${outcome.productsNew} pricesChanged=${outcome.pricesChanged} ` +
    `discountsChanged=${outcome.discountsChanged} productsRemoved=${outcome.productsRemoved} ` +
    `periodicRechecks=${outcome.periodicRechecks} candidatesInspected=${outcome.candidatesInspected} ` +
    `filteredOut=${outcome.filteredOut} handedOff=${outcome.handedOff} durationMs=${outcome.durationMs}`;

  return outcome.reason ? `${base} reason=${outcome.reason}` : base;
}

export function formatDealWatchStartLogLine(sourceSlug: string, watchUrl: string): string {
  return `[watcher] start source=${sourceSlug} url=${watchUrl}`;
}

export function formatDealWatchTickSummaryLine(summary: DealWatchTickSummary): string {
  return (
    `Cheapskit deal watcher: checked=${summary.checked} unchanged=${summary.unchanged} baselined=${summary.baselined} ` +
    `changed=${summary.changed} notWatchable=${summary.notWatchable} errors=${summary.errors} ` +
    `productsSeen=${summary.productsSeen} productsNew=${summary.productsNew} pricesChanged=${summary.pricesChanged} ` +
    `discountsChanged=${summary.discountsChanged} productsRemoved=${summary.productsRemoved} ` +
    `periodicRechecks=${summary.periodicRechecks} candidatesInspected=${summary.candidatesInspected} ` +
    `filteredOut=${summary.filteredOut} handedOff=${summary.handedOff}`
  );
}
