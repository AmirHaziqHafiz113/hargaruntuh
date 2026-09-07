import { describe, expect, it, vi } from "vitest";

// retail-matching.ts imports existing-data-provider.ts for classifyIdentityConfidence, which imports the real supabaseAdmin singleton at module load.
vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: {} }));

import { classifyRetailCandidateMatch, extractSizeTokens, matchRetailCandidate } from "./retail-matching";
import type { RetailAcquisitionQuery } from "./retail-types";

function query(overrides: Partial<RetailAcquisitionQuery> = {}): RetailAcquisitionQuery {
  return { brand: "razer", model: "blackshark v2 x", searchName: "razer blackshark v2 x", ...overrides };
}

describe("extractSizeTokens", () => {
  it("extracts unit-anchored capacity tokens and ignores bare numbers", () => {
    expect(extractSizeTokens("REAIM Air Compressor Engin 30L 1500W Mini Silent")).toEqual([
      { unit: "l", value: 30 },
      { unit: "w", value: 1500 },
    ]);
    expect(extractSizeTokens("Model 2026 Edition")).toEqual([]);
  });
});

describe("classifyRetailCandidateMatch", () => {
  // Test E: a wrong capacity/variant is excluded even when brand+model text otherwise overlaps.
  it("E: rejects a different capacity variant (30L query vs 20L candidate) as LOW confidence", () => {
    const q = query({ brand: "reaim", model: "air compressor engin 30l 1500w", searchName: "reaim air compressor engin 30l 1500w" });

    const result = classifyRetailCandidateMatch("REAIM Air Compressor Engine 20L 1500W Portable", q);

    expect(result.confidence).toBe("LOW");
    expect(result.sizeConflict).toBe(true);
  });

  it("E: a same-brand but different model line (Kraken X vs BlackShark V2 X) is only MEDIUM (ambiguous) — never auto-accepted as HIGH", () => {
    const result = classifyRetailCandidateMatch("Razer Kraken X Gaming Headset", query());

    expect(result.confidence).toBe("MEDIUM");
  });

  it("E: rejects an entirely different brand outright", () => {
    const result = classifyRetailCandidateMatch("Logitech G Pro X Wireless Headset", query());

    expect(result.confidence).toBe("LOW");
  });

  it("accepts a matching capacity token and treats an unmentioned unit as no conflict", () => {
    const q = query({ brand: "reaim", model: "air compressor engin 30l 1500w", searchName: "reaim air compressor engin 30l 1500w" });

    const sameCapacity = classifyRetailCandidateMatch("REAIM Air Compressor Engin 30L 1500W Oil-free", q);
    const noCapacityMentioned = classifyRetailCandidateMatch("REAIM Air Compressor Engin Oil-free Portable", q);

    expect(sameCapacity.confidence).not.toBe("LOW");
    expect(noCapacityMentioned.sizeConflict).toBe(false);
  });

  it("HIGH confidence for an exact brand+model title", () => {
    const result = classifyRetailCandidateMatch("Razer BlackShark V2 X Wired Gaming Headset", query());

    expect(result.confidence).toBe("HIGH");
  });
});

describe("matchRetailCandidate", () => {
  it("accepts deterministically on HIGH confidence without ever calling the AI resolver", async () => {
    const resolveAmbiguous = async (): Promise<"SAME_PRODUCT" | "DIFFERENT_PRODUCT" | "UNCERTAIN"> => "SAME_PRODUCT";
    let called = false;
    const spy = async (...args: Parameters<typeof resolveAmbiguous>) => {
      called = true;
      return resolveAmbiguous(...args);
    };

    const decision = await matchRetailCandidate("Razer BlackShark V2 X", "Razer BlackShark V2 X Wired Gaming Headset", query(), {
      resolveAmbiguous: spy,
    });

    expect(decision.accepted).toBe(true);
    expect(decision.identityConfidence).toBe("HIGH");
    expect(called).toBe(false);
  });

  it("rejects deterministically on LOW confidence without ever calling the AI resolver", async () => {
    let called = false;
    const spy = async () => {
      called = true;
      return "SAME_PRODUCT" as const;
    };

    const decision = await matchRetailCandidate("Razer BlackShark V2 X", "Logitech G Pro X Headset", query(), { resolveAmbiguous: spy });

    expect(decision.accepted).toBe(false);
    expect(called).toBe(false);
  });

  // Test H: AI product-match UNCERTAIN -> observation rejected.
  it("H: rejects an ambiguous (MEDIUM) match when the AI resolver returns UNCERTAIN", async () => {
    const q: RetailAcquisitionQuery = { brand: "razer", model: null, searchName: "razer" };
    const resolveAmbiguous = async () => "UNCERTAIN" as const;

    const decision = await matchRetailCandidate("Razer Something", "Razer Something Else Entirely", q, { resolveAmbiguous });

    expect(decision.accepted).toBe(false);
  });

  it("rejects an ambiguous match when the AI resolver returns DIFFERENT_PRODUCT", async () => {
    const q: RetailAcquisitionQuery = { brand: "razer", model: null, searchName: "razer" };
    const resolveAmbiguous = async () => "DIFFERENT_PRODUCT" as const;

    const decision = await matchRetailCandidate("Razer Something", "Razer Something Else Entirely", q, { resolveAmbiguous });

    expect(decision.accepted).toBe(false);
  });

  it("accepts an ambiguous match with MEDIUM confidence when the AI resolver returns SAME_PRODUCT", async () => {
    const q: RetailAcquisitionQuery = { brand: "razer", model: null, searchName: "razer" };
    const resolveAmbiguous = async () => "SAME_PRODUCT" as const;

    const decision = await matchRetailCandidate("Razer Something", "Razer Something Else Entirely", q, { resolveAmbiguous });

    expect(decision.accepted).toBe(true);
    expect(decision.identityConfidence).toBe("MEDIUM");
  });
});
