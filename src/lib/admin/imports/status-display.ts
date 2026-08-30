/**
 * Pure run-status → display label mapping, shared by the list table and the
 * detail page summary so the rejection-vs-failure rule is defined exactly
 * once. A `succeeded` run with `itemsRejected > 0` is "Succeeded with
 * rejected records" — a rejected record is an expected, item-level outcome
 * (validation/marketplace-mismatch), never evidence the RUN itself failed.
 * Only `status === 'failed'` (or `'cancelled'`) is ever labeled as failed.
 */

import type { BadgeTone } from "@/components/ui/Badge";
import type { ImportRunStatus } from "@/ingestion/types";

export interface RunStatusDisplay {
  label: string;
  tone: BadgeTone;
}

export function describeRunStatus(status: ImportRunStatus, itemsRejected: number): RunStatusDisplay {
  switch (status) {
    case "succeeded":
      return itemsRejected > 0
        ? { label: "Succeeded (with rejected records)", tone: "warn" }
        : { label: "Succeeded", tone: "save" };
    case "failed":
      return { label: "Failed", tone: "danger" };
    case "cancelled":
      return { label: "Cancelled", tone: "neutral" };
    case "running":
      return { label: "Running", tone: "info" };
    case "queued":
    default:
      return { label: "Queued", tone: "neutral" };
  }
}

/** `rejected/received`, only when `received > 0` — never implies the run failed, just a data-quality ratio. */
export function calculateRejectionRate(itemsRejected: number, itemsReceived: number): number | null {
  if (itemsReceived <= 0) {
    return null;
  }

  return itemsRejected / itemsReceived;
}
