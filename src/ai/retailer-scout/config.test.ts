import { describe, expect, it } from "vitest";

import { getAiScoutMinConfidence } from "./config";

describe("getAiScoutMinConfidence — default threshold (Step 0 Part 4)", () => {
  it("defaults to 70 with no env override", () => {
    expect(getAiScoutMinConfidence({})).toBe(70);
  });

  it("honors a valid env override", () => {
    expect(getAiScoutMinConfidence({ AI_SCOUT_MIN_CONFIDENCE: "85" })).toBe(85);
  });

  it("falls back to 70 for an invalid override", () => {
    expect(getAiScoutMinConfidence({ AI_SCOUT_MIN_CONFIDENCE: "not-a-number" })).toBe(70);
    expect(getAiScoutMinConfidence({ AI_SCOUT_MIN_CONFIDENCE: "-5" })).toBe(70);
    expect(getAiScoutMinConfidence({ AI_SCOUT_MIN_CONFIDENCE: "150" })).toBe(70);
  });
});
