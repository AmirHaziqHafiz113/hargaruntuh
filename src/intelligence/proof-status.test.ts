import { describe, expect, it } from "vitest";

import { buildRunDiagnostics } from "./run-diagnostics";
import { deriveStage11Proof, type Stage11StateRow } from "./proof-status";
import { NOW } from "./test-helpers";

const diag = (overrides: Partial<Parameters<typeof buildRunDiagnostics>[0]> = {}) =>
  buildRunDiagnostics({ ranAt: NOW, outcome: "no_usable_evidence", productName: "p", modelCode: "AHXP18YMD", queryKey: "k", collected: null, observationsWritten: 0, requests: 20, invocationRequests: 27, hardLimit: 42, ...overrides });
const row = (overrides: Partial<Stage11StateRow> = {}): Stage11StateRow => ({ productId: "p", lastAttemptAt: NOW.toISOString(), lastSuccessAt: null, observationCount: 0, diagnostics: diag(), backfilled: false, ...overrides });
const state = (rows: Stage11StateRow[], fused = 0) => Object.fromEntries(deriveStage11Proof({ states: rows, storedObservationCount: 0, fusedMarketSnapshots: fused, hardLimit: 42 }).map((r) => [r.label, r.state]));

describe("Stage 11 proof status — never PASS without a real record", () => {
  it("no data: everything is WAITING / UNKNOWN", () => {
    expect(state([])).toEqual({
      "Scheduler execution": "WAITING",
      "Identity-ready candidate": "WAITING",
      "Market refresh attempted": "WAITING",
      "Exact model query": "UNKNOWN",
      "Independent observation": "WAITING",
      "Fused intelligence": "WAITING",
      "Request envelope": "UNKNOWN",
    });
  });

  it("the production run: attempted + exact model query + envelope PASS, but no_usable_evidence stays WAITING", () => {
    const proof = state([row()]);

    expect(proof["Market refresh attempted"]).toBe("PASS");
    expect(proof["Exact model query"]).toBe("PASS");
    expect(proof["Request envelope"]).toBe("PASS");
    expect(proof["Independent observation"]).toBe("WAITING");
    expect(proof["Fused intelligence"]).toBe("WAITING");
  });

  it("observations_written turns Independent observation PASS; fused needs a market-backed deal snapshot", () => {
    const written = row({ lastSuccessAt: NOW.toISOString(), observationCount: 2, diagnostics: diag({ outcome: "observations_written", observationsWritten: 2 }) });

    expect(state([written])["Independent observation"]).toBe("PASS");
    expect(state([written], 0)["Fused intelligence"]).toBe("WAITING");
    expect(state([written], 1)["Fused intelligence"]).toBe("PASS");
  });

  it("a failed save with stale counters is not a pass; legacy rows without a summary are UNKNOWN, not PASS", () => {
    expect(state([row({ observationCount: 3, lastSuccessAt: NOW.toISOString(), diagnostics: diag({ outcome: "provider_failure" }) })])["Independent observation"]).toBe("WAITING");
    expect(state([row({ diagnostics: null })])["Identity-ready candidate"]).toBe("UNKNOWN");
  });

  it("a run over the hard limit FAILs the envelope; the backfill marker is not an attempt", () => {
    expect(state([row({ diagnostics: diag({ invocationRequests: 44 }) })])["Request envelope"]).toBe("FAIL");
    expect(state([row({ backfilled: true, diagnostics: null })])["Scheduler execution"]).toBe("WAITING");
  });
});
