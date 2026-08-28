/**
 * Pure pre-flight checks for running a registered source. No database, no
 * clock — src/operations/imports/run-source.ts supplies the already-loaded
 * `data_sources` row and calls this before ever touching `import_runs`.
 */

import { getSourceRunnability } from "@/ingestion/registry";

import type { RunSourceRejectionReason } from "./types";

export interface SourcePreconditionInput {
  isActive: boolean;
  slug: string;
}

export type SourcePreconditionFailure = Extract<
  RunSourceRejectionReason,
  "source_inactive" | "source_not_registered" | "source_environment_blocked" | "source_not_configured"
>;

/**
 * `null` means the source may run. Order matters: an inactive source is
 * reported as inactive even if it also happens to be unregistered — "this
 * row is turned off" is the more useful, more specific fact for an admin to
 * see first.
 */
export function checkSourcePreconditions(input: SourcePreconditionInput): SourcePreconditionFailure | null {
  if (!input.isActive) {
    return "source_inactive";
  }

  const runnability = getSourceRunnability(input.slug);

  if (!runnability.runnable) {
    switch (runnability.reason) {
      case "not_registered":
        return "source_not_registered";
      case "not_configured":
        return "source_not_configured";
      case "development_only":
      default:
        return "source_environment_blocked";
    }
  }

  return null;
}
