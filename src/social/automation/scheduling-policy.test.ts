import { describe, expect, it } from "vitest";

import { AUTO_SOCIAL_SCHEDULING_CONFIG } from "./config";
import {
  isAutoSocialBudgetExhausted,
  rankQueueCandidates,
  remainingAutoSocialBudget,
  type QueueCandidateInput,
} from "./scheduling-policy";

describe("rankQueueCandidates", () => {
  it("orders by score descending", () => {
    const candidates: QueueCandidateInput[] = [
      { dealId: "a", score: 70, discountPercent: 20, savingsAmount: 30 },
      { dealId: "b", score: 90, discountPercent: 20, savingsAmount: 30 },
      { dealId: "c", score: 80, discountPercent: 20, savingsAmount: 30 },
    ];

    expect(rankQueueCandidates(candidates).map((c) => c.dealId)).toEqual(["b", "c", "a"]);
  });

  it("breaks a score tie by higher savingsAmount", () => {
    const candidates: QueueCandidateInput[] = [
      { dealId: "a", score: 80, discountPercent: 20, savingsAmount: 10 },
      { dealId: "b", score: 80, discountPercent: 20, savingsAmount: 50 },
    ];

    expect(rankQueueCandidates(candidates).map((c) => c.dealId)).toEqual(["b", "a"]);
  });

  it("breaks a score+savings tie by dealId for full determinism", () => {
    const candidates: QueueCandidateInput[] = [
      { dealId: "zzz", score: 80, discountPercent: 20, savingsAmount: 10 },
      { dealId: "aaa", score: 80, discountPercent: 20, savingsAmount: 10 },
    ];

    expect(rankQueueCandidates(candidates).map((c) => c.dealId)).toEqual(["aaa", "zzz"]);
  });

  it("treats a null savingsAmount as 0 for tiebreaking", () => {
    const candidates: QueueCandidateInput[] = [
      { dealId: "a", score: 80, discountPercent: 20, savingsAmount: null },
      { dealId: "b", score: 80, discountPercent: 20, savingsAmount: 5 },
    ];

    expect(rankQueueCandidates(candidates).map((c) => c.dealId)).toEqual(["b", "a"]);
  });

  it("does not mutate the input array", () => {
    const candidates: QueueCandidateInput[] = [
      { dealId: "a", score: 70, discountPercent: 20, savingsAmount: 30 },
      { dealId: "b", score: 90, discountPercent: 20, savingsAmount: 30 },
    ];
    const original = [...candidates];

    rankQueueCandidates(candidates);

    expect(candidates).toEqual(original);
  });
});

describe("remainingAutoSocialBudget / isAutoSocialBudgetExhausted", () => {
  it("returns the full hourly budget when nothing has been created yet", () => {
    const remaining = remainingAutoSocialBudget({ createdLastHour: 0, createdLastDay: 0 }, AUTO_SOCIAL_SCHEDULING_CONFIG);

    expect(remaining).toBe(AUTO_SOCIAL_SCHEDULING_CONFIG.maxAutomatedCandidatesPerHour);
  });

  it("is limited by whichever of the hourly/daily budgets is tighter", () => {
    const remaining = remainingAutoSocialBudget(
      { createdLastHour: 0, createdLastDay: AUTO_SOCIAL_SCHEDULING_CONFIG.maxAutomatedCandidatesPerDay - 1 },
      AUTO_SOCIAL_SCHEDULING_CONFIG
    );

    expect(remaining).toBe(1);
  });

  it("never goes negative even when over budget", () => {
    const remaining = remainingAutoSocialBudget(
      { createdLastHour: AUTO_SOCIAL_SCHEDULING_CONFIG.maxAutomatedCandidatesPerHour + 5, createdLastDay: 0 },
      AUTO_SOCIAL_SCHEDULING_CONFIG
    );

    expect(remaining).toBe(0);
  });

  it("isAutoSocialBudgetExhausted is false while budget remains", () => {
    expect(isAutoSocialBudgetExhausted({ createdLastHour: 0, createdLastDay: 0 }, AUTO_SOCIAL_SCHEDULING_CONFIG)).toBe(
      false
    );
  });

  it("isAutoSocialBudgetExhausted is true once the hourly cap is reached", () => {
    expect(
      isAutoSocialBudgetExhausted(
        { createdLastHour: AUTO_SOCIAL_SCHEDULING_CONFIG.maxAutomatedCandidatesPerHour, createdLastDay: 0 },
        AUTO_SOCIAL_SCHEDULING_CONFIG
      )
    ).toBe(true);
  });

  it("isAutoSocialBudgetExhausted is true once the daily cap is reached, even with hourly budget left", () => {
    expect(
      isAutoSocialBudgetExhausted(
        { createdLastHour: 0, createdLastDay: AUTO_SOCIAL_SCHEDULING_CONFIG.maxAutomatedCandidatesPerDay },
        AUTO_SOCIAL_SCHEDULING_CONFIG
      )
    ).toBe(true);
  });
});
