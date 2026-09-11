import { beforeEach, describe, expect, it } from "vitest";

import { __resetAiIdentityCacheForTests } from "./ai-identity-match";
import { resolveCanonicalProductIdentity, type CanonicalProductCandidate } from "./resolve-canonical-product-identity";

beforeEach(() => {
  __resetAiIdentityCacheForTests();
});

/**
 * Production-safety hardening pass, task section 5: DeepSeek timeout /
 * malformed output / not-configured / a thrown exception must ALL degrade
 * to a conservative, never-merge outcome — ingestion must keep working.
 */
describe("resolveCanonicalProductIdentity — AI failure fails closed", () => {
  const AMBIGUOUS_CANDIDATE: CanonicalProductCandidate[] = [{ id: "p1", name: "Acme Model X Pro", brand: null }];
  const AMBIGUOUS_INPUT = { title: "Acme Model X Pro Max Edition", candidates: AMBIGUOUS_CANDIDATE };

  it("DeepSeek UNAVAILABLE (not configured/timeout/malformed, per ai-identity-match's own contract) -> AMBIGUOUS, never a guessed merge", async () => {
    const result = await resolveCanonicalProductIdentity(AMBIGUOUS_INPUT, { resolveAmbiguous: async () => "UNAVAILABLE" });

    expect(result.result).toBe("AMBIGUOUS");
    expect(result.matchedProductId).toBeNull();
  });

  it("DeepSeek answers UNCERTAIN -> AMBIGUOUS, never a guessed merge", async () => {
    const result = await resolveCanonicalProductIdentity(AMBIGUOUS_INPUT, { resolveAmbiguous: async () => "UNCERTAIN" });

    expect(result.result).toBe("AMBIGUOUS");
  });

  it("the AI call itself throwing (a bug, a network exception the client's own try/catch didn't anticipate) is caught and degrades to AMBIGUOUS rather than crashing ingestion", async () => {
    const result = await resolveCanonicalProductIdentity(AMBIGUOUS_INPUT, {
      resolveAmbiguous: async () => {
        throw new Error("simulated DeepSeek client failure");
      },
    });

    expect(result.result).toBe("AMBIGUOUS");
    expect(result.matchedProductId).toBeNull();
  });

  it("AMBIGUOUS is a conservative, safe result for the caller: never treated as EXACT_MATCH/HIGH_CONFIDENCE_MATCH, so the ingestion boundary creates a new product rather than attaching to an uncertain one", async () => {
    const result = await resolveCanonicalProductIdentity(AMBIGUOUS_INPUT, { resolveAmbiguous: async () => "UNAVAILABLE" });

    expect(["EXACT_MATCH", "HIGH_CONFIDENCE_MATCH"]).not.toContain(result.result);
  });

  it("does not cache an UNAVAILABLE/failure outcome — a later resolution of the SAME pair can still succeed once AI recovers", async () => {
    let callCount = 0;
    const flakyThenRecovered = async () => {
      callCount += 1;

      return callCount === 1 ? "UNAVAILABLE" : "SAME_PRODUCT";
    };

    const first = await resolveCanonicalProductIdentity(AMBIGUOUS_INPUT, { resolveAmbiguous: flakyThenRecovered });
    const second = await resolveCanonicalProductIdentity(AMBIGUOUS_INPUT, { resolveAmbiguous: flakyThenRecovered });

    expect(first.result).toBe("AMBIGUOUS");
    expect(second.result).toBe("HIGH_CONFIDENCE_MATCH");
    expect(callCount).toBe(2);
  });
});
