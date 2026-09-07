import { describe, expect, it } from "vitest";

import { advanceAfterLoadFailure, nextImageLoadAttempt } from "./DealImage";

describe("nextImageLoadAttempt", () => {
  it("retries after the first failed attempt", () => {
    expect(nextImageLoadAttempt(1)).toEqual({ retry: true });
  });

  it("retries after the second failed attempt", () => {
    expect(nextImageLoadAttempt(2)).toEqual({ retry: true });
  });

  it("gives up (does not retry) once attempts are exhausted", () => {
    expect(nextImageLoadAttempt(3)).toEqual({ retry: false });
  });

  it("never retries indefinitely for a genuinely broken URL", () => {
    expect(nextImageLoadAttempt(4)).toEqual({ retry: false });
    expect(nextImageLoadAttempt(100)).toEqual({ retry: false });
  });
});

describe("advanceAfterLoadFailure — the full candidate-list walking policy", () => {
  it("retries the SAME candidate on its first and second failure (transient-failure path)", () => {
    const afterFirstFailure = advanceAfterLoadFailure({ candidateIndex: 0, attempt: 1 }, 2);

    expect(afterFirstFailure).toEqual({ candidateIndex: 0, attempt: 2, exhausted: false, isRetry: true });

    const afterSecondFailure = advanceAfterLoadFailure({ candidateIndex: 0, attempt: 2 }, 2);

    expect(afterSecondFailure).toEqual({ candidateIndex: 0, attempt: 3, exhausted: false, isRetry: true });
  });

  it("B: advances to the next candidate once the current one's retries are exhausted", () => {
    const result = advanceAfterLoadFailure({ candidateIndex: 0, attempt: 3 }, 2);

    expect(result).toEqual({ candidateIndex: 1, attempt: 1, exhausted: false, isRetry: false });
  });

  it("C: advances to a THIRD candidate when the first two are both permanently exhausted", () => {
    // Candidate 0 already exhausted -> now on candidate 1, itself exhausted.
    const result = advanceAfterLoadFailure({ candidateIndex: 1, attempt: 3 }, 3);

    expect(result).toEqual({ candidateIndex: 2, attempt: 1, exhausted: false, isRetry: false });
  });

  it("D: reports exhausted once the LAST candidate's retries are also exhausted", () => {
    const result = advanceAfterLoadFailure({ candidateIndex: 2, attempt: 3 }, 3);

    expect(result).toEqual({ candidateIndex: 2, attempt: 3, exhausted: true, isRetry: false });
  });

  it("reports exhausted immediately for a single-candidate list once its retries run out", () => {
    const result = advanceAfterLoadFailure({ candidateIndex: 0, attempt: 3 }, 1);

    expect(result.exhausted).toBe(true);
  });

  it("never produces more than candidateCount * MAX_LOAD_ATTEMPTS transitions before exhausting (bounded, no infinite loop)", () => {
    const candidateCount = 3;
    let state = { candidateIndex: 0, attempt: 1 };
    let transitions = 0;
    let exhausted = false;

    while (!exhausted && transitions < 100) {
      const result = advanceAfterLoadFailure(state, candidateCount);

      transitions += 1;
      exhausted = result.exhausted;
      state = { candidateIndex: result.candidateIndex, attempt: result.attempt };
    }

    expect(exhausted).toBe(true);
    expect(transitions).toBeLessThanOrEqual(candidateCount * 3);
  });
});
