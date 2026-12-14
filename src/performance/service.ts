/** On-demand entry point: load bounded rows, compute the report. Used by /admin/performance only (never by the scheduler). */

import "server-only";

import { loadPerformanceInput } from "./repository/load";
import { buildPerformanceReport, type PerformanceReport } from "./report";

export async function getPerformanceReport(now: Date = new Date()): Promise<PerformanceReport | null> {
  const input = await loadPerformanceInput(now);

  return input ? buildPerformanceReport(input) : null;
}
