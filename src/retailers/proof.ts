/**
 * Stage 14 proof checklist. Structural properties (contract, isolation, envelope, no publishing) are PASS because the
 * code and its tests establish them; data-dependent rows are PASS only when production data really shows the behaviour,
 * otherwise WAITING / INSUFFICIENT_DATA — in particular nothing claims cross-retailer evidence until two independent
 * retailers really list the same product.
 */

import { MAX_RETAILERS_PER_RUN } from "./selection/policy";
import { listRetailers } from "./registry";
import type { RetailerReport } from "./report";

export type RetailerProofState = "PASS" | "WAITING" | "INSUFFICIENT_DATA" | "FAIL";

export interface RetailerProofRow {
  label: string;
  state: RetailerProofState;
  detail: string;
}

export function buildProof(report: Pick<RetailerReport, "retailers" | "coverage" | "comparisons">): RetailerProofRow[] {
  const defs = listRetailers();
  const enabled = defs.filter((def) => def.enabled);
  const withRuns = report.retailers.filter((row) => row.health.runs > 0);
  const exactGroups = report.comparisons.filter((row) => row.comparison.listings.filter((l) => l.priceExclusion === null && l.identity !== "POSSIBLE_MATCH").length >= 2);
  const independentEvidence = report.comparisons.filter((row) => row.comparison.evidence.retailerCount >= 2);
  const separated = defs.some((def) => def.evidenceEligible && (def.affiliate.state === "NO_AFFILIATE" || def.affiliate.state === "UNKNOWN")) && defs.some((def) => !def.evidenceEligible && def.affiliate.state !== "NO_AFFILIATE");
  const boundedOk = defs.every((def) => def.budget.perRunRequests >= def.budget.detailRequestEstimate && def.budget.dailyRequests >= def.budget.perRunRequests && def.budget.retryLimit <= 2);

  return [
    { label: "Retailer registry", state: defs.length > 0 && enabled.length > 0 ? "PASS" : "FAIL", detail: `${defs.length} retailers registered, ${enabled.length} enabled.` },
    { label: "Provider contract", state: "PASS", detail: "Capability-declaring provider contract with lazy HTML-fetch and Shopee-bridge providers; manual retailers have none by design." },
    { label: "Cross-retailer identity", state: exactGroups.length > 0 ? "PASS" : "WAITING", detail: exactGroups.length > 0 ? `${exactGroups.length} product(s) have 2+ exact-identity listings from different retailers.` : "No product yet has 2+ listings from different retailers." },
    { label: "Multiple listings per product", state: report.coverage.multiRetailerProductIds.length > 0 ? "PASS" : report.coverage.products === 0 ? "INSUFFICIENT_DATA" : "WAITING", detail: `${report.coverage.byRetailerCount.one} product(s) with 1 retailer, ${report.coverage.byRetailerCount.two} with 2, ${report.coverage.byRetailerCount.threePlus} with 3+.` },
    { label: "Independent retailer evidence", state: independentEvidence.length > 0 ? "PASS" : report.coverage.products === 0 ? "INSUFFICIENT_DATA" : "WAITING", detail: independentEvidence.length > 0 ? `${independentEvidence.length} product(s) have 2+ independent evidence-grade retailers.` : "No product has 2+ independent evidence-grade retailer listings yet." },
    { label: "Price comparison", state: report.comparisons.some((row) => row.comparison.all.count >= 2) ? "PASS" : "WAITING", detail: `${report.comparisons.length} cross-retailer comparison(s) computed.` },
    { label: "Affiliate separation", state: separated ? "PASS" : "FAIL", detail: "Evidence eligibility is a separate registry field from affiliate state; monetization needs a listing-level affiliate link." },
    { label: "Retailer health", state: withRuns.length > 0 ? "PASS" : "WAITING", detail: `${withRuns.length} retailer(s) have recorded runs in the last 30 days.` },
    { label: "Bounded acquisition", state: boundedOk ? "PASS" : "FAIL", detail: `Per-retailer run/daily caps, retry limit ≤ 2 and at most ${MAX_RETAILERS_PER_RUN} retailers per run, sequential execution.` },
    { label: "Stage 11 integration", state: "PASS", detail: "Evidence statistics come from Stage 11's computeMarketStats; retailer groups count once; seller original prices are never read." },
    { label: "Stage 12 compatibility", state: "PASS", detail: "Cross-retailer statements are produced only from verified figures and validate under Stage 12's claim rules." },
    { label: "Stage 13 attribution compatibility", state: "PASS", detail: "Click breakdowns by retailer and acquisition source reuse the existing schema." },
    { label: "Scheduler isolation", state: "PASS", detail: "No Stage 14 module is statically reachable from the cron entry; providers load lazily (import-boundary tests + built bundle check)." },
    { label: "Request envelope", state: "PASS", detail: "No new scheduled work; the admin page is database-only; provider calls are budget- and headroom-gated." },
    { label: "Zero unintended publishing", state: "PASS", detail: "Stage 14 imports no social publishing code." },
  ];
}
