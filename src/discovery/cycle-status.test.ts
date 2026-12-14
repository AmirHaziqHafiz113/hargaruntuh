import { describe, expect, it } from "vitest";

import { deriveCycle, deriveDiscoveryProof } from "./cycle-status";
import type { DiscoverySelection } from "./types";

const outcome = { kind: "evaluated" as const, result: "weak_or_rejected", persisted: 3, eligible: 2, verified: 2, activated: 0, weakOrRejected: 2, insufficientMarketEvidence: 0, operational: 0, listingIds: [], dealScores: [] };
const sel = (overrides: Partial<DiscoverySelection>): DiscoverySelection => ({
  id: "s", targetId: "t", keyword: "fan", category: "home", status: "planned", mode: "deterministic", reason: null, strategy: null, deterministicScore: 1, ranking: [],
  plannedAt: "2026-10-10T00:00:00Z", consumedAt: null, importRunId: null, outcome: null, ...overrides,
});
const proof = (selections: DiscoverySelection[]) => Object.fromEntries(deriveDiscoveryProof(selections).map((row) => [row.label, row.state]));

describe("Smart Discovery autonomous cycle", () => {
  it("nothing yet -> NO_PLAN, all WAITING", () => {
    expect(deriveCycle([]).status).toBe("NO_PLAN");
    expect(Object.values(proof([])).every((state) => state === "WAITING")).toBe(true);
  });

  it("a planned target is displayed as waiting for acquisition", () => {
    const cycle = deriveCycle([sel({})]);

    expect(cycle.status).toBe("WAITING_FOR_ACQUISITION");
    expect(proof([sel({})])).toMatchObject({ "Planner executed": "PASS", "Plan exists": "PASS", "Scheduled acquisition": "WAITING", "Plan consumed": "WAITING", "Outcome recorded": "WAITING", "Next plan generated": "WAITING" });
  });

  it("a natural consumption links its import run and records the outcome; with no newer plan it is OUTCOME_RECORDED", () => {
    const consumed = sel({ id: "c", status: "consumed", consumedAt: "2026-10-10T01:00:00Z", importRunId: "run-1", outcome });
    const cycle = deriveCycle([consumed]);

    expect(cycle.status).toBe("OUTCOME_RECORDED");
    expect(cycle.lastConsumed?.importRunId).toBe("run-1");
    expect(proof([consumed])).toMatchObject({ "Scheduled acquisition": "PASS", "Plan consumed": "PASS", "Outcome recorded": "PASS", "Next plan generated": "WAITING" });
  });

  it("consumed without a stored outcome is ACQUISITION_COMPLETED and a FAIL on 'Outcome recorded'", () => {
    const consumed = sel({ status: "consumed", consumedAt: "2026-10-10T01:00:00Z", importRunId: "run-1" });

    expect(deriveCycle([consumed]).status).toBe("ACQUISITION_COMPLETED");
    expect(proof([consumed])["Outcome recorded"]).toBe("FAIL");
  });

  it("a plan made after the consumption makes the next plan ready; superseded rows and manual overrides do not count", () => {
    const consumed = sel({ id: "c", status: "consumed", consumedAt: "2026-10-10T01:00:00Z", importRunId: "run-1", outcome });
    const next = sel({ id: "n", plannedAt: "2026-10-10T02:00:00Z", keyword: "kettle" });
    const old = sel({ id: "x", status: "superseded", plannedAt: "2026-10-11T00:00:00Z" });

    expect(deriveCycle([consumed, next, old]).status).toBe("NEXT_PLAN_READY");
    expect(proof([consumed, next])["Next plan generated"]).toBe("PASS");
    expect(proof([sel({ mode: "manual" })])["Planner executed"]).toBe("WAITING");
    expect(deriveCycle([old]).status).toBe("NO_PLAN");
  });

  it("is pure: deriving never mutates (or consumes) its input", () => {
    const rows = Object.freeze([Object.freeze(sel({}))]);

    expect(() => deriveCycle(rows)).not.toThrow();
    expect(rows[0].status).toBe("planned");
  });
});
