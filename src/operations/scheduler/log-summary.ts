/**
 * Pure, safe-to-log formatting for a scheduler invocation summary. No
 * database, no network. Deliberately renders ONLY the aggregate counts from
 * SchedulerSummary — never `results` (which, while already safe, is still
 * per-source detail this one-line log has no need for), never source
 * configuration, credentials, or raw adapter errors.
 *
 * Callers (the dev route and, later, the Cloudflare scheduled handler) log
 * this string themselves — see the module doc on
 * cloudflare-scheduled-handler.ts for why logging lives at the call site
 * rather than inside run-due-sources.ts.
 */

import type { SchedulerSummary } from "./types";

export function formatSchedulerSummaryLine(summary: SchedulerSummary): string {
  return (
    `Cheapskit scheduler: checked=${summary.checked} due=${summary.due} claimed=${summary.claimed} ` +
    `started=${summary.started} succeeded=${summary.succeeded} failed=${summary.failed} ` +
    `cancelled=${summary.cancelled} busy=${summary.busy} notRunnable=${summary.notRunnable} ` +
    `errors=${summary.errors}`
  );
}
