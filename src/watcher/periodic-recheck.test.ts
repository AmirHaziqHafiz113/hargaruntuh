import { describe, expect, it } from "vitest";

import { selectPeriodicRecheckCandidates, type DealHubProductRecheckCandidate } from "./periodic-recheck";
import type { AiVerificationState } from "@/deals/ai-verification-state";

function candidate(overrides: Partial<DealHubProductRecheckCandidate> = {}): DealHubProductRecheckCandidate {
  return {
    url: "https://www.example.com/product/a",
    discountPercent: null,
    hasPriorityDealStatus: false,
    lastObservedAt: null,
    aiVerification: null,
    ...overrides,
  };
}

const NOW = new Date("2026-09-04T00:00:00.000Z");

function aiState(overrides: Partial<AiVerificationState> = {}): AiVerificationState {
  return {
    version: 1,
    fingerprint: "fp",
    verdict: "UNCERTAIN",
    confidence: 60,
    reason: "x",
    verifiedAt: "2026-09-03T00:00:00.000Z",
    nextEligibleAt: new Date(NOW.getTime() + 12 * 60 * 60 * 1000).toISOString(),
    provider: "deepseek",
    model: "x",
    ...overrides,
  };
}

describe("selectPeriodicRecheckCandidates — bounded (task item 4)", () => {
  it("never returns more than MAX_DEAL_PRODUCT_RECHECKS_PER_TICK (3) even with many eligible candidates", () => {
    const candidates = Array.from({ length: 24 }, (_, index) =>
      candidate({ url: `https://www.example.com/product/${index}`, discountPercent: index })
    );

    const selected = selectPeriodicRecheckCandidates(candidates);

    expect(selected).toHaveLength(3);
  });

  it("respects a custom, smaller limit", () => {
    const candidates = [candidate({ url: "a" }), candidate({ url: "b" })];

    expect(selectPeriodicRecheckCandidates(candidates, 1)).toHaveLength(1);
  });

  it("returns nothing for a zero/negative limit", () => {
    expect(selectPeriodicRecheckCandidates([candidate()], 0)).toEqual([]);
  });

  it("returns every candidate when there are fewer than the limit", () => {
    expect(selectPeriodicRecheckCandidates([candidate({ url: "a" }), candidate({ url: "b" })])).toHaveLength(2);
  });
});

describe("selectPeriodicRecheckCandidates — top priority: active/candidate deal truth-refresh (scheduled-capacity prioritization follow-up: KEPT above every AI-scheduling tier)", () => {
  it("prefers a product with hasPriorityDealStatus over an equal-tier one without, when discounts tie", () => {
    const candidates = [
      candidate({ url: "https://www.example.com/product/no-deal", discountPercent: 20, hasPriorityDealStatus: false }),
      candidate({ url: "https://www.example.com/product/has-deal", discountPercent: 20, hasPriorityDealStatus: true }),
    ];

    const selected = selectPeriodicRecheckCandidates(candidates, 1);

    expect(selected[0].url).toBe("https://www.example.com/product/has-deal");
  });

  it("starvation-safe rotation follow-up: hasPriorityDealStatus no longer outranks a LOWER (more urgent) AI-scheduling tier — never-verified (tier 2) is tried before an active/candidate deal that is merely retry-due (tier 3), regardless of discount or deal status", () => {
    const candidates = [
      candidate({ url: "https://www.example.com/product/bigger-discount-never-verified", discountPercent: 40, hasPriorityDealStatus: false, aiVerification: null }),
      candidate({
        url: "https://www.example.com/product/has-deal-retry-due",
        discountPercent: 10,
        hasPriorityDealStatus: true,
        aiVerification: aiState({ nextEligibleAt: new Date(NOW.getTime() - 1000).toISOString() }),
      }),
    ];

    const selected = selectPeriodicRecheckCandidates(candidates, 1, NOW);

    expect(selected[0].url).toBe("https://www.example.com/product/bigger-discount-never-verified");
  });

  it("production starvation regression (PROVEN in production — Midea vs. Haier): hasPriorityDealStatus no longer grants a permanent top rank within the SAME tier either — age (lastObservedAt) decides, so a repeatedly-unchanged active/candidate deal cannot monopolize the slot forever while an older, ordinary product in the SAME tier is starved", () => {
    const candidates = [
      // "Midea": stable active/candidate deal, VERIFIED-unblocked (tier 4),
      // JUST refreshed — the exact repeating production shape.
      candidate({
        url: "https://www.senheng.com.my/product/midea-10kg-8kg-washer-dryer-inverter/",
        discountPercent: 30,
        hasPriorityDealStatus: true,
        lastObservedAt: NOW.toISOString(),
        aiVerification: aiState({ verdict: "VERIFIED", nextEligibleAt: null }),
      }),
      // "Haier": ordinary, ALSO VERIFIED-unblocked (SAME tier 4), but far
      // older and no deal — under the OLD code this could never even be
      // compared against Midea's own age because Midea's hasPriorityDealStatus
      // forced it into a separate, always-lower rank number.
      candidate({
        url: "https://www.senheng.com.my/product/haier-20kg-top-load-washer-inverter/",
        discountPercent: 15,
        hasPriorityDealStatus: false,
        lastObservedAt: "2020-01-01T00:00:00.000Z",
        aiVerification: aiState({ verdict: "VERIFIED", nextEligibleAt: null }),
      }),
    ];

    const selected = selectPeriodicRecheckCandidates(candidates, 1, NOW);

    expect(selected[0].url).toBe("https://www.senheng.com.my/product/haier-20kg-top-load-washer-inverter/");
  });

  it("scarce-capacity refinement follow-up: an active/candidate deal with a KNOWN FUTURE cooldown no longer monopolizes the top slot — an ordinary, currently-actionable (never-verified) product is tried first instead", () => {
    const candidates = [
      candidate({ url: "https://www.example.com/product/never-verified", discountPercent: 5, hasPriorityDealStatus: false, aiVerification: null }),
      candidate({
        url: "https://www.example.com/product/has-deal-in-cooldown",
        discountPercent: 40,
        hasPriorityDealStatus: true,
        aiVerification: aiState({ nextEligibleAt: new Date(NOW.getTime() + 12 * 60 * 60 * 1000).toISOString() }),
      }),
    ];

    const selected = selectPeriodicRecheckCandidates(candidates, 2, NOW);

    // Truth-refresh is NEVER removed — the cooldown deal is still selected,
    // just no longer ahead of a currently-actionable ordinary product.
    expect(selected.map((c) => c.url)).toEqual([
      "https://www.example.com/product/never-verified",
      "https://www.example.com/product/has-deal-in-cooldown",
    ]);
  });

  it("scarce-capacity refinement follow-up: an active/candidate deal with a KNOWN FUTURE cooldown no longer beats an ORDINARY future-cooldown product either — both future-cooldown ranks are now MERGED, ordered by rotation (oldest lastObservedAt) instead", () => {
    const activeDealInCooldown = candidate({
      url: "https://www.example.com/product/active-deal-fresh-observation",
      discountPercent: 40,
      hasPriorityDealStatus: true,
      lastObservedAt: "2026-09-03T12:00:00.000Z", // fresher — rechecked recently
      aiVerification: aiState({ nextEligibleAt: new Date(NOW.getTime() + 12 * 60 * 60 * 1000).toISOString() }),
    });
    const ordinaryInCooldownButOlder = candidate({
      url: "https://www.example.com/product/ordinary-stale-observation",
      discountPercent: 5,
      hasPriorityDealStatus: false,
      lastObservedAt: "2020-01-01T00:00:00.000Z", // far staler — most due for rotation
      aiVerification: aiState({ nextEligibleAt: new Date(NOW.getTime() + 12 * 60 * 60 * 1000).toISOString() }),
    });

    const selected = selectPeriodicRecheckCandidates([activeDealInCooldown, ordinaryInCooldownButOlder], 2, NOW);

    // Rotation (oldest observation), NOT active/candidate status, decides
    // ordering WITHIN the merged future-cooldown tier — an active/candidate
    // deal that was just rechecked must not repeatedly win the scarce slot
    // over a genuinely stale ordinary product merely for being active.
    expect(selected.map((c) => c.url)).toEqual([
      "https://www.example.com/product/ordinary-stale-observation",
      "https://www.example.com/product/active-deal-fresh-observation",
    ]);
  });
});

describe("selectPeriodicRecheckCandidates — AI-scheduling tiers (scheduled-capacity prioritization follow-up, MOST IMPORTANT ordering)", () => {
  it("a never-verified product (no ai_verification at all) is selected before one already known to be inside an active retry cooldown, even with a smaller discount", () => {
    const cooldownProduct = candidate({
      url: "https://www.example.com/product/cooldown",
      discountPercent: 42,
      aiVerification: aiState({ nextEligibleAt: new Date(NOW.getTime() + 12 * 60 * 60 * 1000).toISOString() }),
    });
    const neverVerified = candidate({
      url: "https://www.example.com/product/never-verified",
      discountPercent: 19,
      aiVerification: null,
    });

    const selected = selectPeriodicRecheckCandidates([cooldownProduct, neverVerified], 1, NOW);

    expect(selected[0].url).toBe("https://www.example.com/product/never-verified");
  });

  it("a product whose retry cooldown has already elapsed (nextEligibleAt in the past) is selected before one still inside an active cooldown", () => {
    const retryDue = candidate({
      url: "https://www.example.com/product/retry-due",
      aiVerification: aiState({ nextEligibleAt: new Date(NOW.getTime() - 1000).toISOString() }),
    });
    const cooldownActive = candidate({
      url: "https://www.example.com/product/cooldown-active",
      aiVerification: aiState({ nextEligibleAt: new Date(NOW.getTime() + 1000).toISOString() }),
    });

    const selected = selectPeriodicRecheckCandidates([cooldownActive, retryDue], 1, NOW);

    expect(selected[0].url).toBe("https://www.example.com/product/retry-due");
  });

  it("a retry-due product is selected before a never-verified one is NOT required — never-verified (tier 2) still outranks retry-due (tier 3)", () => {
    const retryDue = candidate({
      url: "https://www.example.com/product/retry-due",
      aiVerification: aiState({ nextEligibleAt: new Date(NOW.getTime() - 1000).toISOString() }),
    });
    const neverVerified = candidate({ url: "https://www.example.com/product/never-verified", aiVerification: null });

    const selected = selectPeriodicRecheckCandidates([retryDue, neverVerified], 1, NOW);

    expect(selected[0].url).toBe("https://www.example.com/product/never-verified");
  });

  it("a VERIFIED product with no cooldown timer (nextEligibleAt=null) is selected before one still inside an active retry cooldown", () => {
    const verifiedSkipUntilChanged = candidate({
      url: "https://www.example.com/product/verified",
      aiVerification: aiState({ verdict: "VERIFIED", nextEligibleAt: null }),
    });
    const cooldownActive = candidate({
      url: "https://www.example.com/product/cooldown",
      aiVerification: aiState({ nextEligibleAt: new Date(NOW.getTime() + 1000).toISOString() }),
    });

    const selected = selectPeriodicRecheckCandidates([cooldownActive, verifiedSkipUntilChanged], 1, NOW);

    expect(selected[0].url).toBe("https://www.example.com/product/verified");
  });

  it("full production-shape ordering: never-verified > retry-due > VERIFIED-skip-until-changed > active-cooldown, regardless of discount", () => {
    const neverVerified = candidate({ url: "https://www.example.com/product/never-verified", discountPercent: 5, aiVerification: null });
    const retryDue = candidate({
      url: "https://www.example.com/product/retry-due",
      discountPercent: 5,
      aiVerification: aiState({ nextEligibleAt: new Date(NOW.getTime() - 1000).toISOString() }),
    });
    const verifiedSkip = candidate({
      url: "https://www.example.com/product/verified-skip",
      discountPercent: 5,
      aiVerification: aiState({ verdict: "VERIFIED", nextEligibleAt: null }),
    });
    const cooldownActive = candidate({
      url: "https://www.example.com/product/cooldown-active",
      discountPercent: 42,
      aiVerification: aiState({ nextEligibleAt: new Date(NOW.getTime() + 1000).toISOString() }),
    });

    const selected = selectPeriodicRecheckCandidates([cooldownActive, verifiedSkip, retryDue, neverVerified], 4, NOW);

    expect(selected.map((c) => c.url)).toEqual([
      "https://www.example.com/product/never-verified",
      "https://www.example.com/product/retry-due",
      "https://www.example.com/product/verified-skip",
      "https://www.example.com/product/cooldown-active",
    ]);
  });

  it("cooldown products are never permanently excluded — still selected once capacity remains after every higher tier is exhausted", () => {
    const cooldownActive = candidate({
      url: "https://www.example.com/product/cooldown",
      aiVerification: aiState({ nextEligibleAt: new Date(NOW.getTime() + 1000).toISOString() }),
    });
    const neverVerified = candidate({ url: "https://www.example.com/product/never-verified", aiVerification: null });

    const selected = selectPeriodicRecheckCandidates([cooldownActive, neverVerified], 2, NOW);

    expect(selected).toHaveLength(2);
    expect(selected.map((c) => c.url)).toContain("https://www.example.com/product/cooldown");
  });
});

describe("selectPeriodicRecheckCandidates — discount is a tiebreak WITHIN an AI-scheduling tier, never above it", () => {
  it("picks the largest discountPercent first when AI tiers are equal", () => {
    const candidates = [
      candidate({ url: "https://www.example.com/product/low", discountPercent: 5 }),
      candidate({ url: "https://www.example.com/product/high", discountPercent: 36 }),
      candidate({ url: "https://www.example.com/product/mid", discountPercent: 17 }),
    ];

    const selected = selectPeriodicRecheckCandidates(candidates, 1);

    expect(selected[0].url).toBe("https://www.example.com/product/high");
  });

  it("treats a null discount as lower priority than any observed discount, within the same tier", () => {
    const candidates = [
      candidate({ url: "https://www.example.com/product/none", discountPercent: null }),
      candidate({ url: "https://www.example.com/product/small", discountPercent: 1 }),
    ];

    const selected = selectPeriodicRecheckCandidates(candidates, 1);

    expect(selected[0].url).toBe("https://www.example.com/product/small");
  });
});

describe("selectPeriodicRecheckCandidates — oldest detail-page price observation (further tiebreak)", () => {
  it("prefers the OLDEST observation when discount, deal status, and AI tier all tie", () => {
    const candidates = [
      candidate({ url: "https://www.example.com/product/fresh", discountPercent: 15, lastObservedAt: "2026-08-30T00:00:00Z" }),
      candidate({ url: "https://www.example.com/product/stale", discountPercent: 15, lastObservedAt: "2026-01-01T00:00:00Z" }),
    ];

    const selected = selectPeriodicRecheckCandidates(candidates, 1);

    expect(selected[0].url).toBe("https://www.example.com/product/stale");
  });

  it("treats a never-observed product (null) as older than any observed timestamp", () => {
    const candidates = [
      candidate({ url: "https://www.example.com/product/observed", discountPercent: 15, lastObservedAt: "2020-01-01T00:00:00Z" }),
      candidate({ url: "https://www.example.com/product/never-observed", discountPercent: 15, lastObservedAt: null }),
    ];

    const selected = selectPeriodicRecheckCandidates(candidates, 1);

    expect(selected[0].url).toBe("https://www.example.com/product/never-observed");
  });
});

describe("selectPeriodicRecheckCandidates — deterministic rotation (task's own explicit requirement)", () => {
  it("produces the identical order for the identical input, every call", () => {
    const candidates = [
      candidate({ url: "https://www.example.com/product/b", discountPercent: 10 }),
      candidate({ url: "https://www.example.com/product/a", discountPercent: 10 }),
      candidate({ url: "https://www.example.com/product/c", discountPercent: 10 }),
    ];

    const first = selectPeriodicRecheckCandidates(candidates, 3).map((c) => c.url);
    const second = selectPeriodicRecheckCandidates([...candidates], 3).map((c) => c.url);

    expect(first).toEqual(second);
    // Full tie on discount/deal-status/AI-tier/observation -> alphabetical url tiebreak.
    expect(first).toEqual([
      "https://www.example.com/product/a",
      "https://www.example.com/product/b",
      "https://www.example.com/product/c",
    ]);
  });

  it("is never affected by the input array's own iteration order (sorted purely by priority fields)", () => {
    const a = candidate({ url: "https://www.example.com/product/a", discountPercent: 30 });
    const b = candidate({ url: "https://www.example.com/product/b", discountPercent: 10 });

    expect(selectPeriodicRecheckCandidates([a, b], 1)[0].url).toBe(a.url);
    expect(selectPeriodicRecheckCandidates([b, a], 1)[0].url).toBe(a.url);
  });

  it("guarantees full rotation over time: rechecking a product refreshes its observation to the FRESHEST, dropping it to the back of the next selection", () => {
    const now = new Date().toISOString();
    const candidates = [
      candidate({ url: "https://www.example.com/product/a", discountPercent: 10, lastObservedAt: "2020-01-01T00:00:00Z" }),
      candidate({ url: "https://www.example.com/product/b", discountPercent: 10, lastObservedAt: "2021-01-01T00:00:00Z" }),
    ];

    const firstTick = selectPeriodicRecheckCandidates(candidates, 1);
    expect(firstTick[0].url).toBe("https://www.example.com/product/a");

    // Simulate the recheck refreshing product a's own observation.
    const afterRecheck = candidates.map((c) => (c.url === firstTick[0].url ? { ...c, lastObservedAt: now } : c));
    const secondTick = selectPeriodicRecheckCandidates(afterRecheck, 1);

    expect(secondTick[0].url).toBe("https://www.example.com/product/b");
  });

  it("exact production regression test (task item 5): A (Midea), B (Haier), C (another washer) on one hub, budget allows only ONE detail inspection per tick — B must win tick 2, C must eventually win, no permanent starvation of any of them", () => {
    let candidates = [
      // A (Midea) is currently the OLDEST — it legitimately wins tick 1 on
      // age alone, exactly like the real system's own rotation would pick
      // it first before ever refreshing it.
      candidate({ url: "https://www.senheng.com.my/product/midea-10kg-8kg-washer-dryer-inverter/", discountPercent: 30, hasPriorityDealStatus: true, lastObservedAt: "2019-01-01T00:00:00.000Z" }),
      candidate({ url: "https://www.senheng.com.my/product/haier-20kg-top-load-washer-inverter/", discountPercent: 15, hasPriorityDealStatus: false, lastObservedAt: "2019-06-01T00:00:00.000Z" }),
      candidate({ url: "https://www.senheng.com.my/product/another-washer/", discountPercent: 5, hasPriorityDealStatus: false, lastObservedAt: "2020-01-01T00:00:00.000Z" }),
    ];

    // Tick 1: A (Midea) is selected and successfully inspected — its own
    // observation timestamp advances to now, exactly what
    // markProductPageObserved() does after ANY successful fetch (see
    // process-watch-target.test.ts's own coverage of that call site).
    const tick1 = selectPeriodicRecheckCandidates(candidates, 1);

    expect(tick1[0].url).toBe("https://www.senheng.com.my/product/midea-10kg-8kg-washer-dryer-inverter/");
    candidates = candidates.map((c) => (c.url === tick1[0].url ? { ...c, lastObservedAt: new Date().toISOString() } : c));

    // Tick 2: B (Haier) — still the OLDEST remaining candidate — MUST win,
    // never deferred forever behind a just-refreshed A.
    const tick2 = selectPeriodicRecheckCandidates(candidates, 1);

    expect(tick2[0].url).toBe("https://www.senheng.com.my/product/haier-20kg-top-load-washer-inverter/");
    candidates = candidates.map((c) => (c.url === tick2[0].url ? { ...c, lastObservedAt: new Date().toISOString() } : c));

    // Tick 3: C (another washer) is now the oldest remaining — it must
    // eventually be selected too, never permanently starved by A/B.
    const tick3 = selectPeriodicRecheckCandidates(candidates, 1);

    expect(tick3[0].url).toBe("https://www.senheng.com.my/product/another-washer/");
  });
});

describe("selectPeriodicRecheckCandidates — eligibility is entirely the caller's own responsibility (never a catalogue crawler)", () => {
  it("only ever selects from the exact candidate pool it was given — an empty pool (e.g. an ordinary catalogue page with no validated hub) yields nothing", () => {
    expect(selectPeriodicRecheckCandidates([])).toEqual([]);
  });
});
