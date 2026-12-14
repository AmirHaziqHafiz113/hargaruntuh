/** On-demand entry point for /admin/retailers (database reads only; never used by the scheduler). */

import "server-only";

import { loadRetailerInput } from "./repository/load";
import { buildRetailerReport, type RetailerReport } from "./report";

export async function getRetailerReport(now: Date = new Date()): Promise<RetailerReport | null> {
  const input = await loadRetailerInput(now);

  return input ? buildRetailerReport(input) : null;
}
