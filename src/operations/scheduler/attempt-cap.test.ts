import { describe, expect, it } from "vitest";

import { processWithAttemptCap } from "./attempt-cap";

interface FakeCandidate {
  id: string;
  countsTowardCap: boolean;
}

interface FakeResult {
  id: string;
  outcome: "not_due" | "attempted";
}

async function attempt(candidate: FakeCandidate): Promise<FakeResult> {
  return { id: candidate.id, outcome: candidate.countsTowardCap ? "attempted" : "not_due" };
}

const countsTowardCap = (result: FakeResult) => result.outcome !== "not_due";

function candidates(pattern: readonly boolean[]): FakeCandidate[] {
  return pattern.map((countsTowardCap, index) => ({ id: `c${index}`, countsTowardCap }));
}

describe("processWithAttemptCap", () => {
  it("10 unregistered/not-due candidates do not prevent a later runnable candidate from being considered", async () => {
    // First 10 candidates are skipped (not_due — e.g. unregistered or
    // environment-blocked), the 11th is genuinely runnable.
    const pattern = [...Array(10).fill(false), true];

    const results = await processWithAttemptCap(candidates(pattern), attempt, countsTowardCap, 10);

    expect(results).toHaveLength(11);
    expect(results[10]).toEqual({ id: "c10", outcome: "attempted" });
  });

  it("attempted/claimed candidates never exceed the cap", async () => {
    const pattern = Array(20).fill(true);

    const results = await processWithAttemptCap(candidates(pattern), attempt, countsTowardCap, 10);

    expect(results).toHaveLength(10);
    expect(results.every((result) => result.outcome === "attempted")).toBe(true);
  });

  it("stops entirely once the cap is reached, leaving later candidates (due or not) unexamined", async () => {
    // 5 skipped, then 10 attempted (reaching the cap), then 5 more that
    // would also have counted — those last 5 must never be examined at all.
    const pattern = [...Array(5).fill(false), ...Array(10).fill(true), ...Array(5).fill(true)];

    const results = await processWithAttemptCap(candidates(pattern), attempt, countsTowardCap, 10);

    expect(results).toHaveLength(15);
    expect(results.filter((result) => result.outcome === "attempted")).toHaveLength(10);
  });

  it("examines every candidate when the cap is never reached", async () => {
    const pattern = [true, false, true, false, false];

    const results = await processWithAttemptCap(candidates(pattern), attempt, countsTowardCap, 10);

    expect(results).toHaveLength(5);
    expect(results.filter((result) => result.outcome === "attempted")).toHaveLength(2);
  });
});
