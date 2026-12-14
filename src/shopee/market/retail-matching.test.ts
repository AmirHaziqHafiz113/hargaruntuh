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

  describe("RetailMatchDecision.aiOutcome — the FINAL match result, explicit rather than re-derivable from identityConfidence alone", () => {
    it("is 'NOT_USED' on a deterministic HIGH accept — AI never consulted", async () => {
      const decision = await matchRetailCandidate("Razer BlackShark V2 X", "Razer BlackShark V2 X Wired Gaming Headset", query());

      expect(decision.aiOutcome).toBe("NOT_USED");
    });

    it("is 'NOT_USED' on a deterministic LOW reject — AI never consulted", async () => {
      const decision = await matchRetailCandidate("Razer BlackShark V2 X", "Logitech G Pro X Headset", query());

      expect(decision.aiOutcome).toBe("NOT_USED");
    });

    it("is 'SAME_PRODUCT' on an AI-confirmed MEDIUM accept — the exact signal unknown-retailer-verification.ts's fix depends on", async () => {
      const q: RetailAcquisitionQuery = { brand: "razer", model: null, searchName: "razer" };
      const decision = await matchRetailCandidate("Razer Something", "Razer Something Else Entirely", q, { resolveAmbiguous: async () => "SAME_PRODUCT" });

      expect(decision.accepted).toBe(true);
      expect(decision.identityConfidence).toBe("MEDIUM");
      expect(decision.aiOutcome).toBe("SAME_PRODUCT");
    });

    it("is 'DIFFERENT_PRODUCT' on an AI-rejected MEDIUM reject", async () => {
      const q: RetailAcquisitionQuery = { brand: "razer", model: null, searchName: "razer" };
      const decision = await matchRetailCandidate("Razer Something", "Razer Something Else Entirely", q, { resolveAmbiguous: async () => "DIFFERENT_PRODUCT" });

      expect(decision.aiOutcome).toBe("DIFFERENT_PRODUCT");
    });

    it("is 'UNCERTAIN' when the AI resolver itself answers UNCERTAIN", async () => {
      const q: RetailAcquisitionQuery = { brand: "razer", model: null, searchName: "razer" };
      const decision = await matchRetailCandidate("Razer Something", "Razer Something Else Entirely", q, { resolveAmbiguous: async () => "UNCERTAIN" });

      expect(decision.aiOutcome).toBe("UNCERTAIN");
    });

    it("is 'UNAVAILABLE' when the resolver itself reports the AI call as unavailable — distinct from a genuine UNCERTAIN answer", async () => {
      const q: RetailAcquisitionQuery = { brand: "razer", model: null, searchName: "razer" };
      const decision = await matchRetailCandidate("Razer Something", "Razer Something Else Entirely", q, { resolveAmbiguous: async () => "UNAVAILABLE" });

      expect(decision.accepted).toBe(false);
      expect(decision.aiOutcome).toBe("UNAVAILABLE");
    });
  });
});

describe("resolveAmbiguousRetailMatchWithAI — distinguishes AI-unavailable from AI-genuinely-uncertain", () => {
  it("returns UNAVAILABLE (not UNCERTAIN) when the underlying DeepSeek call fails/isn't configured", async () => {
    vi.doMock("@/ai/deepseek/client", () => ({
      callDeepSeekChatJSON: vi.fn(async () => ({ status: "not_configured" as const, latencyMs: 0 })),
    }));
    vi.resetModules();

    const { resolveAmbiguousRetailMatchWithAI } = await import("./retail-matching");

    const outcome = await resolveAmbiguousRetailMatchWithAI("Razer Something", "Razer Something Else", {
      brand: "razer",
      model: null,
      searchName: "razer",
    });

    expect(outcome).toBe("UNAVAILABLE");

    vi.doUnmock("@/ai/deepseek/client");
    vi.resetModules();
  });
});

describe("explicit model code identity (production: Senheng/Kuang Huat IDENTITY_LOW on a Sharp J-Tech aircond)", () => {
  const sharp = (overrides: Partial<RetailAcquisitionQuery> = {}): RetailAcquisitionQuery =>
    query({ brand: "sharp", model: "J-Tech Inverter Plasmacluster Air Conditioner 2.0HP", modelNumber: "AHXP18YMD", searchName: "sharp j-tech inverter plasmacluster air conditioner 2.0hp", ...overrides });

  it("an exact-model retailer page (reordered title, code present) reaches HIGH — no AI needed", () => {
    expect(classifyRetailCandidateMatch("SHARP 2.0HP J-Tech Inverter Air Conditioner AHXP18YMD", sharp())).toEqual({ confidence: "HIGH", sizeConflict: false });
    expect(classifyRetailCandidateMatch("Sharp Aircond AHXP-18YMD", sharp({ modelNumber: "AHXP-18YMD" })).confidence).toBe("HIGH");
  });

  it("a family-only page (same words, no code) stays rejected", () => {
    expect(classifyRetailCandidateMatch("Sharp J-Tech Inverter Plasmacluster Air Conditioner 2.0HP", sharp()).confidence).toBe("LOW");
  });

  it("a wrong model suffix/different code stays rejected", () => {
    expect(classifyRetailCandidateMatch("Sharp 2.0HP J-Tech Air Conditioner AHXP18YMD-W", sharp()).confidence).toBe("LOW");
    expect(classifyRetailCandidateMatch("Sharp 2.0HP J-Tech Air Conditioner AHXP18YMDX", sharp()).confidence).toBe("LOW");
    expect(classifyRetailCandidateMatch("Sharp 1.5HP J-Tech Air Conditioner AHXP13YMD", sharp()).confidence).toBe("LOW");
  });

  it("the right code but a conflicting capacity is still rejected (1.0HP vs 2.0HP)", () => {
    expect(classifyRetailCandidateMatch("Sharp 1.0HP Air Conditioner AHXP18YMD", sharp())).toEqual({ confidence: "LOW", sizeConflict: true });
  });

  it("the brand is still required", () => {
    expect(classifyRetailCandidateMatch("Daikin Aircond AHXP18YMD", sharp()).confidence).toBe("LOW");
  });

  it("no model code: behaviour unchanged (MEDIUM goes to the existing AI path)", () => {
    expect(classifyRetailCandidateMatch("Sharp Inverter Air Conditioner", sharp({ modelNumber: null })).confidence).toBe("MEDIUM");
  });

  it("explainLowIdentity names the cause with a fixed word only", async () => {
    const { explainLowIdentity } = await import("./retail-matching");

    expect(explainLowIdentity("Aircond AHXP18YMD", sharp())).toBe("brand_missing");
    expect(explainLowIdentity("Sharp Air Conditioner 2.0HP", sharp())).toBe("model_code_missing");
    expect(explainLowIdentity("Sharp 1.0HP Air Conditioner AHXP18YMD", sharp())).toBe("size_conflict");
  });
});
