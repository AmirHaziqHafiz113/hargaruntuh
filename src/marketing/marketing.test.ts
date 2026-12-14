import { describe, expect, it, vi } from "vitest";

import { finalizeCopy, LINK_PLACEHOLDER, requestAiTemplates } from "./ai-copy";
import { chooseAngle } from "./angles";
import { MARKETING_CHANNELS } from "./channels";
import { validateCopy, type ClaimFacts } from "./claims";
import { MARKETING } from "./config";
import { computeEconomics } from "./economics";
import { checkMarketingEligibility } from "./eligibility";
import { evaluateFatigue } from "./fatigue";
import { buildMarketingPlan, claimFactsFor, copyInputFor } from "./plan";
import { decideSchedule, isInPostingWindow } from "./schedule";
import { isMarketingPlannerDue } from "./schedule-gate";
import { hoursBefore, makeFacts, NOW, priorPost, strongIntelligence, URL_X } from "./test-helpers";
import type { MarketingDealFacts } from "./types";

const eligibility = (facts: MarketingDealFacts) => checkMarketingEligibility(facts, computeEconomics(facts, NOW), NOW);
const plan = (facts: MarketingDealFacts, history = [] as ReturnType<typeof priorPost>[], occupied = {}) =>
  buildMarketingPlan({ facts, history, occupied, now: NOW, destinationFor: (platform) => `https://cheapskit.com/products/${facts.productSlug}?src=${platform}&campaign=c1` });

describe("eligibility — deal quality gates run before any content or AI", () => {
  it("a verified strong deal is eligible", () => {
    expect(eligibility(makeFacts()).eligible).toBe(true);
  });

  it("rejects weak / unsafe / low-confidence evidence", () => {
    expect(eligibility(makeFacts({ intelligence: strongIntelligence({ safeForAutomatedActivation: false, unsafeReasons: ["single source"] }) })).blockers).toContain("stage11_unsafe");
    expect(eligibility(makeFacts({ intelligence: strongIntelligence({ confidence: "LOW" }) })).blockers).toContain("low_confidence");
    expect(eligibility(makeFacts({ intelligence: null })).blockers).toContain("no_intelligence_snapshot");
  });

  it("a seller's own original price cannot create a marketing claim", () => {
    const facts = makeFacts({ intelligence: strongIntelligence({ referenceSource: "seller_original_price", historicalPosition: "normal_price", marketPosition: "no_market_data", marketMedian: null, marketRetailerCount: 0 }) });
    const economics = computeEconomics(facts, NOW);

    expect(economics.reference).toBeNull();
    expect(economics.savingRm).toBeNull();
    expect(checkMarketingEligibility(facts, economics, NOW).blockers).toContain("no_independent_reference");
    expect(plan(facts).decision).toBe("SKIP");
  });

  it("the deal row's own reference_price is never a claim source — only the fused snapshot reference is", () => {
    const sellerOnly = makeFacts({ referencePrice: 5000, intelligence: strongIntelligence({ referencePrice: null, historicalPosition: "normal_price", marketPosition: "no_market_data", marketMedian: null, marketRetailerCount: 0 }) });

    expect(computeEconomics(sellerOnly, NOW).reference).toBeNull();
    expect(computeEconomics(makeFacts({ referencePrice: 5000 }), NOW).reference).toBe(1199);
  });

  it("unavailable, expired, stale and un-linkable deals are not queued", () => {
    expect(eligibility(makeFacts({ stock: "out_of_stock" })).blockers).toContain("out_of_stock");
    expect(eligibility(makeFacts({ dealStatus: "expired" })).blockers).toContain("deal_not_active");
    expect(eligibility(makeFacts({ expiresAt: hoursBefore(1) })).blockers).toContain("deal_expired");
    expect(eligibility(makeFacts({ listingLastSeenAt: hoursBefore(100) })).blockers).toContain("stale_price");
    expect(eligibility(makeFacts({ intelligence: strongIntelligence({ computedAt: hoursBefore(100) }) })).blockers).toContain("stale_evidence");
  });

  it("a missing affiliate/product URL is handled safely (ineligible, no throw)", () => {
    const result = eligibility(makeFacts({ hasDestination: false, productSlug: null }));

    expect(result.eligible).toBe(false);
    expect(result.blockers).toEqual(expect.arrayContaining(["missing_destination", "missing_product_slug"]));
  });
});

describe("angles — only claims the stored evidence supports", () => {
  it("historical low needs meaningful history", () => {
    const strong = makeFacts({ intelligence: strongIntelligence({ historicalPosition: "new_historical_low" }) });
    const weak = makeFacts({ intelligence: strongIntelligence({ historicalPosition: "new_historical_low", historyQuality: "limited" }) });

    expect(computeEconomics(strong, NOW).historicalLow).toBe("all_time_observed");
    expect(chooseAngle(strong, computeEconomics(strong, NOW))?.angle).toBe("HISTORICAL_LOW");
    expect(computeEconomics(weak, NOW).historicalLow).toBeNull();
  });

  it("limited stock / urgency / popularity are never offered without their evidence", () => {
    const facts = makeFacts();
    const economics = computeEconomics(facts, NOW);
    const supported = chooseAngle(facts, economics)?.supported ?? [];

    expect(supported).not.toContain("LIMITED_STOCK");
    expect(supported).not.toContain("POPULAR_PRODUCT");
    expect(economics.endsWithin24h).toBe(false);
    expect(chooseAngle(makeFacts({ stock: "low_stock" }), computeEconomics(makeFacts({ stock: "low_stock" }), NOW))?.supported).toContain("LIMITED_STOCK");
  });

  it("no evidence-backed angle -> null", () => {
    const facts = makeFacts({ intelligence: strongIntelligence({ referencePrice: null, historicalPosition: "normal_price", marketPosition: "no_market_data", marketMedian: null }) });

    expect(chooseAngle(facts, computeEconomics(facts, NOW))).toBeNull();
  });
});

describe("claim validation — deterministic, not prompt-based", () => {
  const facts = makeFacts();
  const economics = computeEconomics(facts, NOW);
  const claim: ClaimFacts = { currentPrice: 899, economics, rrpAvailable: false, popularSupported: false, destinationUrl: URL_X, platform: "x" };
  const check = (text: string) => validateCopy(`${text}\n${URL_X}`, claim);

  it("accepts mathematically supported RM and percentage claims", () => {
    expect(economics.savingRm).toBe(300);
    expect(economics.savingPct).toBe(25);
    expect(check("RM899 now, RM300 less, 25% off").valid).toBe(true);
  });

  it("rejects a wrong RM saving, wrong percentage and invented price", () => {
    expect(check("Save RM500").violations.map((v) => v.code)).toContain("unsupported_amount");
    expect(check("40% off").violations.map((v) => v.code)).toContain("unsupported_percent");
    expect(check("Only RM799").valid).toBe(false);
  });

  it("lowest-price claims need the matching history", () => {
    expect(check("Lowest price we've tracked").violations.map((v) => v.code)).toContain("unsupported_historical_low");
    expect(check("Lowest price in the last 90 days").valid).toBe(true); // fixture has a 90-day low
    expect(check("Cheapest in Malaysia").violations.map((v) => v.code)).toContain("unprovable_best_price");
  });

  it("rejects fabricated urgency, scarcity, demand, offers and seller-price wording", () => {
    for (const phrase of ["Today only!", "Limited stock, hurry", "Selling fast", "Free shipping included", "Was RM1,500 original price", "Bestseller everyone loves"]) {
      expect(check(phrase).valid, phrase).toBe(false);
    }
  });

  it("requires the Cheapskit link and forbids other links", () => {
    expect(validateCopy("RM899 now", claim).violations.map((v) => v.code)).toContain("missing_link");
    expect(check("see https://evil.example/x").violations.map((v) => v.code)).toContain("foreign_url");
  });
});

describe("renderers", () => {
  const facts = makeFacts({ productName: "Sony WH-1000XM5 ".repeat(20) });
  const economics = computeEconomics(facts, NOW);
  const angle = chooseAngle(facts, economics)!;
  const input = copyInputFor(facts, economics, angle, URL_X);

  it("X obeys the 280 limit even with a huge title and keeps the link; every output validates", () => {
    const text = MARKETING_CHANNELS.x.render(input);

    expect(text.length).toBeLessThanOrEqual(280);
    expect(text).toContain(URL_X);
    expect(validateCopy(text, claimFactsFor(facts, economics, "x", URL_X)).valid).toBe(true);
  });

  it("Threads is a distinct, longer-form rendering within 500 characters", () => {
    const x = MARKETING_CHANNELS.x.render(input);
    const threads = MARKETING_CHANNELS.threads.render(input);

    expect(threads).not.toBe(x);
    expect(threads.length).toBeLessThanOrEqual(500);
    expect(threads.split("\n").length).toBeGreaterThan(x.split("\n").length);
    expect(validateCopy(threads, claimFactsFor(facts, economics, "threads", URL_X)).valid).toBe(true);
  });

  it("every angle's template passes its own validation", () => {
    const base = makeFacts({ clicks30d: 20, stock: "low_stock", expiresAt: new Date(NOW.getTime() + 5 * 3_600_000).toISOString(), currentPrice: 1500, intelligence: strongIntelligence({ referencePrice: 2000, historicalPosition: "new_historical_low", marketMedian: 1800 }) });
    const e = computeEconomics(base, NOW);

    for (const angleName of ["HISTORICAL_LOW", "BELOW_MARKET", "BIG_RM_SAVING", "BIG_PERCENT_DISCOUNT", "PREMIUM_DEAL", "PRICE_DROP", "POPULAR_PRODUCT", "LIMITED_STOCK", "VALUE_PICK"] as const) {
      for (const platform of ["x", "threads"] as const) {
        for (let variant = 0; variant < 3; variant += 1) {
          const text = MARKETING_CHANNELS[platform].render({ ...copyInputFor(base, e, { angle: angleName, evidence: [], supported: [angleName] }, URL_X), }, variant);
          const result = validateCopy(text, claimFactsFor(base, e, platform, URL_X));

          expect(result.violations, `${angleName}/${platform}/v${variant}: ${text}`).toEqual([]);
        }
      }
    }
  });
});

describe("fatigue / duplicate control", () => {
  const facts = makeFacts();

  it("same deal and same product are suppressed", () => {
    expect(evaluateFatigue(facts, [priorPost()], "x", NOW).suppress).toBe(true);
    expect(evaluateFatigue(facts, [priorPost({ dealId: "other-deal", at: hoursBefore(30) })], "x", NOW).suppress).toBe(true);
  });

  it("cooldowns are per platform and rejected/cancelled posts do not count", () => {
    expect(evaluateFatigue(facts, [priorPost({ platform: "threads" })], "x", NOW).suppress).toBe(false);
    expect(evaluateFatigue(facts, [priorPost({ status: "rejected" }), priorPost({ status: "cancelled" })], "x", NOW).suppress).toBe(false);
  });

  it("a major new price drop bypasses the cooldown; a trivial one does not", () => {
    const cheaper = makeFacts({ currentPrice: 749 }); // 16.7% / RM150 below the RM899 last posted
    const slightly = makeFacts({ currentPrice: 890 });

    expect(evaluateFatigue(cheaper, [priorPost()], "x", NOW)).toMatchObject({ suppress: false, bypassedCooldown: true });
    expect(evaluateFatigue(slightly, [priorPost()], "x", NOW).suppress).toBe(true);
  });

  it("older same-product posts only reduce the score; merchant and category saturation add penalties", () => {
    const soft = evaluateFatigue(facts, [priorPost({ dealId: "d0", at: hoursBefore(24 * 5) })], "x", NOW);

    expect(soft.suppress).toBe(false);
    expect(soft.penalties.map((p) => p.key)).toContain("recentProductPost");

    const crowded = evaluateFatigue(makeFacts({ productId: "p-new", dealId: "d-new" }), [1, 2, 3].map((n) => priorPost({ dealId: `d${n}`, productId: `p${n}`, at: hoursBefore(n) })), "x", NOW);

    expect(crowded.penalties.map((p) => p.key)).toEqual(expect.arrayContaining(["recentMerchantPost", "recentCategorySaturation"]));
  });
});

describe("scheduling", () => {
  it("posts now for a top score, otherwise takes the next free spaced slot; never outside the window", () => {
    expect(decideSchedule({ now: NOW, score: 90, urgent: false, expiresAt: null, occupied: [] }).action).toBe("POST_NOW");

    const spaced = decideSchedule({ now: NOW, score: 60, urgent: false, expiresAt: null, occupied: [NOW.toISOString()] });

    expect(spaced.action).toBe("SCHEDULE");
    if (spaced.action === "SCHEDULE") {
      expect(Math.abs(Date.parse(spaced.at) - NOW.getTime())).toBeGreaterThanOrEqual(45 * 60_000);
      expect(isInPostingWindow(Date.parse(spaced.at))).toBe(true);
    }
  });

  it("does not stack posts at night and skips a deal about to expire", () => {
    const night = new Date("2026-10-14T18:00:00Z"); // 02:00 MYT

    const decision = decideSchedule({ now: night, score: 95, urgent: false, expiresAt: null, occupied: [] });

    expect(decision.action).toBe("SCHEDULE");
    if (decision.action === "SCHEDULE") expect(isInPostingWindow(Date.parse(decision.at))).toBe(true);
    expect(decideSchedule({ now: NOW, score: 95, urgent: true, expiresAt: new Date(NOW.getTime() + 20 * 60_000).toISOString(), occupied: [] }).action).toBe("SKIP");
  });

  it("respects the per-platform daily cap", () => {
    const dayStart = Date.parse("2026-10-14T00:00:00Z");
    const occupied = Array.from({ length: 6 }, (_, i) => new Date(dayStart + (i + 1) * 90 * 60_000).toISOString());

    expect(decideSchedule({ now: NOW, score: 60, urgent: false, expiresAt: null, occupied })).toMatchObject({ action: "SCHEDULE" });
  });
});

describe("plan — separates deal quality from marketing value", () => {
  it("promotes a strong deal with explained score, evidence-based angle and per-platform previews", () => {
    const result = plan(makeFacts());

    expect(result.decision).toBe("PROMOTE");
    expect(result.score.total).toBeGreaterThanOrEqual(MARKETING.MIN_SCORE);
    expect(result.score.components.map((c) => c.key)).toEqual(["dealStrength", "audienceAppeal", "savingsValue", "confidence", "freshness", "urgency", "novelty"]);
    expect(result.angle?.evidence.length).toBeGreaterThan(0);
    expect(result.previews.x?.validation.valid).toBe(true);
    expect(result.previews.threads?.validation.valid).toBe(true);
  });

  it("a legitimate but unexciting deal is skipped for marketing value, not quality", () => {
    const meh = makeFacts({ currentPrice: 1090, intelligence: strongIntelligence({ historicalPosition: "below_90d_median", marketPosition: "no_market_data", marketMedian: null, marketRetailerCount: 0, dealConfidence: "MEDIUM" }), brand: null, category: null });
    const result = plan(meh);

    expect(result.eligibility.eligible).toBe(true);
    expect(result.decision).toBe("SKIP");
  });

  it("a recently-posted deal is skipped with the duplicate reason", () => {
    const result = plan(makeFacts(), [priorPost({ platform: "x" }), priorPost({ platform: "threads" })]);

    expect(result.decision).toBe("SKIP");
    expect(result.skipReason).toMatch(/already posted/);
  });

  it("category / merchant crowding lowers the score", () => {
    const crowded = [1, 2, 3].map((n) => priorPost({ dealId: `d${n}`, productId: `p${n}`, platform: "x", at: hoursBefore(n) }));

    expect(plan(makeFacts(), crowded).score.total).toBeLessThan(plan(makeFacts()).score.total);
  });
});

describe("AI phrasing — never trusted, never required, never live in tests", () => {
  const facts = makeFacts();
  const economics = computeEconomics(facts, NOW);
  const angle = chooseAngle(facts, economics)!;
  const request = { title: facts.productName, brand: facts.brand, merchant: "Senheng", currentPrice: 899, economics, angle: angle.angle, evidence: angle.evidence, platforms: ["x", "threads"] as const };
  const claimFacts = claimFactsFor(facts, economics, "x", URL_X);
  const input = copyInputFor(facts, economics, angle, URL_X);

  it("AI failure falls back to deterministic copy", async () => {
    const down = vi.fn(async () => ({ status: "timeout" }));

    expect(await requestAiTemplates(request, down)).toBeNull();
    expect(finalizeCopy({ platform: "x", input, claimFacts }).source).toBe("deterministic");
    expect(await requestAiTemplates(request, async () => ({ status: "ok", content: "not json" }))).toBeNull();
  });

  it("valid AI phrasing is accepted (after substitution + validation)", async () => {
    const call = vi.fn(async () => ({ status: "ok", content: JSON.stringify({ x: `Lowest price in the last 90 days: RM899 vs RM1,199, ${LINK_PLACEHOLDER}`, threads: `Nice one. RM899 now. ${LINK_PLACEHOLDER}` }) }));
    const templates = await requestAiTemplates(request, call);

    expect(call).toHaveBeenCalledTimes(1);
    expect(finalizeCopy({ platform: "x", input, claimFacts, template: templates!.x })).toMatchObject({ source: "ai" });
  });

  it("a wrong AI claim is rejected and replaced by validated deterministic copy", async () => {
    for (const bad of [`Lowest price ever! RM899 ${LINK_PLACEHOLDER}`, `Save RM600 today only ${LINK_PLACEHOLDER}`, `RM899, selling fast ${LINK_PLACEHOLDER}`]) {
      const result = finalizeCopy({ platform: "x", input, claimFacts, template: bad });

      expect(result.source).toBe("deterministic");
      expect(result.validation.valid).toBe(true);
    }
  });

  it("AI templates missing the link placeholder are discarded", async () => {
    expect(await requestAiTemplates(request, async () => ({ status: "ok", content: JSON.stringify({ x: "no link here" }) }))).toBeNull();
  });
});

describe("opt-in scheduled planner gate", () => {
  it("is off unless MARKETING_PLANNER_SCHEDULED=true, and then only on its own minutes", () => {
    const at22 = new Date("2026-10-14T04:22:00Z");

    expect(isMarketingPlannerDue(at22, {})).toBe(false);
    expect(isMarketingPlannerDue(at22, { MARKETING_PLANNER_SCHEDULED: "true" })).toBe(true);
    expect(isMarketingPlannerDue(new Date("2026-10-14T04:52:00Z"), { MARKETING_PLANNER_SCHEDULED: "true" })).toBe(true);
    expect(isMarketingPlannerDue(new Date("2026-10-14T04:07:00Z"), { MARKETING_PLANNER_SCHEDULED: "true" })).toBe(false);
  });
});
