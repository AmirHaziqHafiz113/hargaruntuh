/**
 * Cost-optimization diagnostics (task Part B section 21) — plain,
 * structured, single-line console output so a real reduction in
 * Tavily/DeepSeek calls is observable in logs without instrumenting a
 * dashboard. Deliberately logs ONLY the stage name and a coarse result
 * tag — never an API key, affiliate secret, raw HTML, full Tavily
 * response, or private header.
 */

export type CostOptimizationStage = "deal-analysis" | "market-discovery" | "tavily" | "deal-judge" | "product-match";

export function logCostOptimization(stage: CostOptimizationStage, result: string): void {
  console.log(`[cost-optimization] stage=${stage} result=${result}`);
}
