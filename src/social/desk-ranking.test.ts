import { describe, expect, it } from "vitest";

import { computeSocialDeskRankScore, rankSocialDeskCandidates, type SocialDeskRankInput } from "./desk-ranking";

function candidate(overrides: Partial<SocialDeskRankInput> = {}): SocialDeskRankInput {
  return {
    campaignId: "c1",
    dealScore: 70,
    discountPercent: 20,
    savingsAmount: 100,
    ageHours: 1,
    recentClickCount: 0,
    sourceIsTrusted: true,
    ...overrides,
  };
}

describe("computeSocialDeskRankScore", () => {
  it("K: is a pure, deterministic function of its input — same input, same output", () => {
    const a = computeSocialDeskRankScore(candidate());
    const b = computeSocialDeskRankScore(candidate());

    expect(a).toBe(b);
  });

  it("a higher deal score ranks higher, all else equal", () => {
    const low = computeSocialDeskRankScore(candidate({ dealScore: 50 }));
    const high = computeSocialDeskRankScore(candidate({ dealScore: 90 }));

    expect(high).toBeGreaterThan(low);
  });

  it("a fresher candidate ranks higher than a stale one, all else equal", () => {
    const fresh = computeSocialDeskRankScore(candidate({ ageHours: 0 }));
    const stale = computeSocialDeskRankScore(candidate({ ageHours: 23 }));

    expect(fresh).toBeGreaterThan(stale);
  });

  it("an untrusted source is penalized but never disqualified (never negative infinity/NaN)", () => {
    const score = computeSocialDeskRankScore(candidate({ sourceIsTrusted: false }));

    expect(Number.isFinite(score)).toBe(true);
  });
});

describe("rankSocialDeskCandidates", () => {
  it("K: sorts highest rank first, deterministic tie-break by campaignId", () => {
    const candidates = [
      candidate({ campaignId: "b", dealScore: 70 }),
      candidate({ campaignId: "a", dealScore: 70 }),
      candidate({ campaignId: "c", dealScore: 95 }),
    ];

    const ranked = rankSocialDeskCandidates(candidates);

    expect(ranked[0].campaignId).toBe("c");
    // Tie on score -> alphabetical campaignId tie-break.
    expect(ranked[1].campaignId).toBe("a");
    expect(ranked[2].campaignId).toBe("b");
  });

  it("L: Top Pick is simply the highest-ranked entry — no separate stored concept needed", () => {
    const candidates = [candidate({ campaignId: "low", dealScore: 40 }), candidate({ campaignId: "top", dealScore: 99 })];

    const [topPick] = rankSocialDeskCandidates(candidates);

    expect(topPick.campaignId).toBe("top");
  });
});
