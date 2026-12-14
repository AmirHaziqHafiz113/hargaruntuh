/**
 * Read-only, deterministic derivation of the Smart Discovery autonomous cycle from PERSISTED selection rows:
 *
 *   planned target -> scheduled Shopee acquisition -> selection consumed -> outcome recorded -> next target planned
 *
 * Pure: it never reads or writes anything, so displaying it can never consume or modify a plan. Every PASS requires a
 * real row that proves the step; absent evidence is WAITING, never PASS.
 */

import type { DiscoverySelection } from "./types";

export type CycleStatus = "NO_PLAN" | "WAITING_FOR_ACQUISITION" | "ACQUISITION_COMPLETED" | "OUTCOME_RECORDED" | "NEXT_PLAN_READY";
export type ProofState = "PASS" | "WAITING" | "UNKNOWN" | "FAIL";

export interface ProofRow {
  label: string;
  state: ProofState;
  detail: string;
}

const time = (iso: string | null): number => (iso ? Date.parse(iso) : Number.NaN);

/** `selections` in any order; superseded rows are ignored (they were replaced, never run). */
export function deriveCycle(selections: readonly DiscoverySelection[]): {
  status: CycleStatus;
  planned: DiscoverySelection | null;
  lastConsumed: DiscoverySelection | null;
} {
  const live = selections.filter((selection) => selection.status !== "superseded");
  const planned = live.filter((selection) => selection.status === "planned").sort((a, b) => time(b.plannedAt) - time(a.plannedAt))[0] ?? null;
  const lastConsumed =
    live
      .filter((selection) => selection.status === "consumed" && selection.consumedAt !== null)
      .sort((a, b) => time(b.consumedAt) - time(a.consumedAt))[0] ?? null;

  if (!planned && !lastConsumed) return { status: "NO_PLAN", planned, lastConsumed };
  if (!lastConsumed) return { status: "WAITING_FOR_ACQUISITION", planned, lastConsumed };
  if (lastConsumed.outcome === null) return { status: "ACQUISITION_COMPLETED", planned, lastConsumed };
  if (planned && time(planned.plannedAt) >= time(lastConsumed.consumedAt)) return { status: "NEXT_PLAN_READY", planned, lastConsumed };

  return { status: "OUTCOME_RECORDED", planned, lastConsumed };
}

export function deriveDiscoveryProof(selections: readonly DiscoverySelection[]): ProofRow[] {
  const live = selections.filter((selection) => selection.status !== "superseded");
  const { status, planned, lastConsumed } = deriveCycle(selections);
  const consumed = live.filter((selection) => selection.status === "consumed");
  const planner = live.some((selection) => selection.mode !== "manual");

  return [
    { label: "Planner executed", state: planner ? "PASS" : "WAITING", detail: planner ? "A planner-made (AI/deterministic) selection exists." : "No planner-made selection yet (manual overrides do not count)." },
    { label: "Plan exists", state: planned ? "PASS" : "WAITING", detail: planned ? `Planned "${planned.keyword}".` : "Nothing is planned right now." },
    {
      label: "Scheduled acquisition",
      state: consumed.some((selection) => selection.importRunId !== null) ? "PASS" : "WAITING",
      detail: consumed.some((selection) => selection.importRunId !== null) ? "A scheduled run searched a planned target and is linked to its import run." : "No consumed selection is linked to an import run yet.",
    },
    { label: "Plan consumed", state: consumed.length > 0 ? "PASS" : "WAITING", detail: consumed.length > 0 ? `${consumed.length} selection(s) consumed.` : "No planned target has been consumed yet." },
    {
      label: "Outcome recorded",
      state: consumed.some((selection) => selection.outcome !== null) ? "PASS" : consumed.length > 0 ? "FAIL" : "WAITING",
      detail: consumed.some((selection) => selection.outcome !== null) ? "A consumed selection carries its acquisition outcome." : consumed.length > 0 ? "A selection was consumed but no outcome was stored." : "Nothing consumed yet.",
    },
    {
      label: "Next plan generated",
      state: status === "NEXT_PLAN_READY" ? "PASS" : "WAITING",
      detail: status === "NEXT_PLAN_READY" && lastConsumed ? "A new target was planned after the last consumption." : "No target has been planned after a consumption yet.",
    },
  ];
}
