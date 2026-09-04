import { describe, expect, it } from "vitest";

import { createExpensiveEvaluationBudget, MAX_EXPENSIVE_DEAL_EVALUATIONS_PER_TICK } from "./expensive-evaluation-budget";

describe("createExpensiveEvaluationBudget", () => {
  it("defaults to MAX_EXPENSIVE_DEAL_EVALUATIONS_PER_TICK with nothing spent", () => {
    const budget = createExpensiveEvaluationBudget();

    expect(budget.used).toBe(0);
    expect(budget.remaining).toBe(MAX_EXPENSIVE_DEAL_EVALUATIONS_PER_TICK);
    expect(budget.canEvaluate()).toBe(true);
  });

  it("canEvaluate flips to false once the budget is fully spent", () => {
    const budget = createExpensiveEvaluationBudget(2);

    budget.recordEvaluation();
    expect(budget.canEvaluate()).toBe(true);
    budget.recordEvaluation();
    expect(budget.canEvaluate()).toBe(false);
    expect(budget.used).toBe(2);
    expect(budget.remaining).toBe(0);
  });

  it("remaining never goes negative", () => {
    const budget = createExpensiveEvaluationBudget(1);

    budget.recordEvaluation();
    budget.recordEvaluation();
    budget.recordEvaluation();

    expect(budget.remaining).toBe(0);
    expect(budget.canEvaluate()).toBe(false);
  });

  it("subrequest-exhaustion hardening: the default is small enough to leave headroom for the rest of the same scheduled invocation (2 chains x ~14 worst-case subrequests = ~28, comfortably under a 50-subrequest ceiling alongside everything else the tick still has to do)", () => {
    expect(MAX_EXPENSIVE_DEAL_EVALUATIONS_PER_TICK).toBeLessThanOrEqual(3);
    expect(MAX_EXPENSIVE_DEAL_EVALUATIONS_PER_TICK).toBeGreaterThanOrEqual(1);
  });
});
