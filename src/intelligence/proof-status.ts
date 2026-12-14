/**
 * Stage 11 proof checklist derived ONLY from persisted data (state rows with run summaries, stored observations, deal
 * snapshots). A row is PASS only when a real record proves it; with no evidence it is WAITING, or UNKNOWN when the
 * records predate run summaries and cannot say. Pure and read-only.
 */

import type { ProofRow } from "@/discovery/cycle-status";

import type { RunDiagnostics } from "./run-diagnostics";

export interface Stage11StateRow {
  productId: string;
  lastAttemptAt: string;
  lastSuccessAt: string | null;
  observationCount: number;
  /** Null for rows written before run summaries existed (or by the backfill). */
  diagnostics: RunDiagnostics | null;
  /** True for the one-time backfill marker (not a refresh attempt). */
  backfilled: boolean;
}

export interface Stage11Input {
  states: readonly Stage11StateRow[];
  /** Fresh independent (non-marketplace) observations currently stored; null when unavailable. */
  storedObservationCount: number | null;
  /** Recent deal snapshots whose fused reference actually used market evidence. */
  fusedMarketSnapshots: number;
  /** Active deals whose canonical product has fresh stored observations; null when unknown. */
  matchedActiveDeals?: number | null;
  /** Of those, how many do not yet carry a snapshot that used market evidence (reconciliation pending). */
  awaitingSnapshot?: number;
  hardLimit: number;
}

export function deriveStage11Proof(input: Stage11Input): ProofRow[] {
  const attempts = input.states.filter((state) => !state.backfilled);
  const withDiagnostics = attempts.filter((state) => state.diagnostics !== null);
  const diags = withDiagnostics.map((state) => state.diagnostics!);
  // A run summary is authoritative for its own row; only rows without one fall back to the stored counters.
  const wrote = attempts.some((state) =>
    state.diagnostics ? state.diagnostics.outcome === "observations_written" && state.diagnostics.observationsWritten > 0 : state.observationCount > 0 && state.lastSuccessAt !== null
  );
  const coded = diags.filter((diag) => diag.strategy === "exact_model_code");
  const storedFresh = input.storedObservationCount ?? 0;
  const observationsPresent = wrote || storedFresh > 0;
  const overLimit = diags.some((diag) => diag.withinHardLimit === false);
  const metered = diags.filter((diag) => diag.withinHardLimit !== null);

  return [
    { label: "Scheduler execution", state: attempts.length > 0 ? "PASS" : "WAITING", detail: attempts.length > 0 ? `${attempts.length} refresh attempt(s) recorded.` : "No refresh attempt has been recorded yet." },
    {
      label: "Identity-ready candidate",
      state: diags.some((diag) => diag.queryKey !== null) ? "PASS" : attempts.length > 0 ? "UNKNOWN" : "WAITING",
      detail: diags.some((diag) => diag.queryKey !== null) ? "A refresh ran for a product with a usable query key." : attempts.length > 0 ? "Attempts predate run summaries." : "Nothing attempted yet.",
    },
    { label: "Market refresh attempted", state: attempts.length > 0 ? "PASS" : "WAITING", detail: attempts.length > 0 ? "Acquisition was attempted at least once." : "No acquisition attempt recorded." },
    {
      label: "Exact model query",
      state: coded.length > 0 ? "PASS" : diags.length > 0 ? "WAITING" : "UNKNOWN",
      detail: coded.length > 0 ? "A refresh used an exact model code." : diags.length > 0 ? "No refreshed product has carried a model code yet." : "No run summaries recorded yet.",
    },
    {
      label: "Independent observation",
      state: observationsPresent ? "PASS" : "WAITING",
      detail: observationsPresent ? `Independent retailer observations exist (${storedFresh} fresh stored).` : "Runs ended without usable independent evidence (no_usable_evidence is not a pass).",
    },
    {
      label: "Fused intelligence",
      state: input.fusedMarketSnapshots > 0 ? "PASS" : "WAITING",
      detail: fusionDetail(input, storedFresh),
    },
    {
      label: "Request envelope",
      state: overLimit ? "FAIL" : metered.length > 0 ? "PASS" : "UNKNOWN",
      detail: overLimit ? `A run exceeded the ${input.hardLimit}-request envelope.` : metered.length > 0 ? `${metered.length} metered run(s), all within ${input.hardLimit}.` : "No metered run summary yet.",
    },
  ];
}

/** Distinguishes "no evidence", "evidence for products with no active deal" (legitimate) and "deals awaiting reconciliation". */
function fusionDetail(input: Stage11Input, observations: number): string {
  if (input.fusedMarketSnapshots > 0) return `${input.fusedMarketSnapshots} recent deal(s) fused market evidence.`;

  const matched = input.matchedActiveDeals;

  if (matched === null || matched === undefined) return `observations=${observations}; no recent deal snapshot used market evidence yet.`;
  if (observations === 0) return "observations=0 — nothing to fuse yet.";
  if (matched === 0) return `observations=${observations} matchedActiveDeals=0 eligibleForFusion=0 — the observed products have no active deal right now (a legitimate state, not a fusion fault).`;

  return `observations=${observations} matchedActiveDeals=${matched} eligibleForFusion=${input.awaitingSnapshot ?? matched} — these deals have evidence but no snapshot yet; the maintenance reconciliation (or the next refresh) will write it.`;
}
