/**
 * The Cheapskit funnel, built ONLY from stages the database can observe reliably. A stage that cannot be observed is
 * reported as UNSUPPORTED (with the reason) rather than estimated. There is no purchase/conversion stage because no
 * purchase data exists.
 *
 * Progression rates are computed only between adjacent stages that count the SAME unit and where the later stage is a
 * real subset of the earlier one (the post stages are one cohort: posts created inside the window). Everything else
 * shows a null rate and says why.
 */

import type { AttributedClick, PerformanceInput } from "../types";

export type FunnelStageId = "DISCOVERED" | "INGESTED" | "VERIFIED" | "DEAL_ACTIVATED" | "MARKETING_ELIGIBLE" | "CONTENT_GENERATED" | "QUEUED" | "PUBLISHED" | "CLICKED";
export type StageSupport = "OBSERVED" | "PARTIAL" | "UNSUPPORTED";

export interface FunnelStage {
  stage: FunnelStageId;
  unit: "items" | "listings" | "deals" | "posts";
  support: StageSupport;
  count: number | null;
  /** Exactly what is counted. */
  definition: string;
  /** Data-completeness warning, when the count is a lower bound or covers only part of the pipeline. */
  warning: string | null;
  /** Items lost from the previous stage — only when the previous stage is comparable (same unit, nested). */
  dropOff: number | null;
  progressionRate: number | null;
  comparableNote: string | null;
}

const DAY_MS = 86_400_000;
const QUEUED_STATUSES = new Set(["approved", "scheduled", "publishing", "published", "failed"]);

export function buildFunnel(input: PerformanceInput, attributed: readonly AttributedClick[], windowDays = 30): FunnelStage[] {
  const since = input.now.getTime() - windowDays * DAY_MS;
  const inWindow = (iso: string) => Date.parse(iso) >= since;
  const cohort = input.posts.filter((post) => inWindow(post.createdAt));
  const queued = cohort.filter((post) => QUEUED_STATUSES.has(post.status));
  const published = cohort.filter((post) => post.status === "published" && post.publishedAt !== null);
  const clickedPostIds = new Set(attributed.filter((entry) => entry.post && entry.flags.indexOf("click_before_publish") === -1).map((entry) => entry.post!.id));
  const clickedPublished = published.filter((post) => clickedPostIds.has(post.id));
  const runs = input.runs.filter((run) => inWindow(run.startedAt));
  const verifiedRuns = runs.filter((run) => run.verified !== null);
  const postWarning = input.postsTruncated ? "Post history was truncated at the row limit; counts are a lower bound." : null;

  const raw: Array<Omit<FunnelStage, "dropOff" | "progressionRate" | "comparableNote">> = [
    { stage: "DISCOVERED", unit: "items", support: "PARTIAL", count: runs.length > 0 ? runs.reduce((sum, run) => sum + run.itemsReceived, 0) : input.runs.length > 0 ? 0 : null, definition: "Items received by import runs started in the window (import_runs.items_received, all sources).", warning: "Counts items fetched by sources, not unique products." },
    { stage: "INGESTED", unit: "listings", support: input.funnelCounts.listingsIngested === null ? "UNSUPPORTED" : "OBSERVED", count: input.funnelCounts.listingsIngested, definition: "Listings first seen in the window (listings.first_seen_at).", warning: null },
    { stage: "VERIFIED", unit: "items", support: verifiedRuns.length > 0 ? "PARTIAL" : "UNSUPPORTED", count: verifiedRuns.length > 0 ? verifiedRuns.reduce((sum, run) => sum + (run.verified ?? 0), 0) : null, definition: "Candidates the Shopee verification pipeline completed (import_runs verification report).", warning: "Only Shopee runs carry a verification report; other sources are not counted." },
    { stage: "DEAL_ACTIVATED", unit: "deals", support: input.funnelCounts.dealsActive === null ? "UNSUPPORTED" : "PARTIAL", count: input.funnelCounts.dealsActive, definition: "Deals detected in the window that are active now.", warning: "Lower bound: a deal that already expired cannot be told apart from one that never activated." },
    { stage: "MARKETING_ELIGIBLE", unit: "deals", support: "UNSUPPORTED", count: null, definition: "Deals the Stage 12 gates would allow.", warning: "Stage 12 recomputes eligibility on demand and does not persist skipped decisions, so this cannot be observed historically." },
    { stage: "CONTENT_GENERATED", unit: "posts", support: "OBSERVED", count: cohort.length, definition: "Social posts created in the window (all sources, all statuses).", warning: postWarning },
    { stage: "QUEUED", unit: "posts", support: "PARTIAL", count: queued.length, definition: "Cohort posts that reached approved / scheduled / publishing / published / failed.", warning: "Lower bound: a post approved and later cancelled is not counted." },
    { stage: "PUBLISHED", unit: "posts", support: "OBSERVED", count: published.length, definition: "Cohort posts with status published AND a publish timestamp.", warning: published.length === 0 ? "No post has been published yet — nothing downstream of this stage can be measured." : null },
    { stage: "CLICKED", unit: "posts", support: published.length === 0 ? "PARTIAL" : "OBSERVED", count: clickedPublished.length, definition: "Published cohort posts with at least one attributed affiliate click.", warning: "Attributed clicks only (click campaign must match the post's campaign id)." },
  ];

  return raw.map((stage, i) => {
    const prev = i > 0 ? raw[i - 1] : null;
    const comparable = prev !== null && prev.unit === stage.unit && prev.count !== null && stage.count !== null && prev.support !== "UNSUPPORTED" && stage.support !== "UNSUPPORTED" && stage.count <= prev.count;
    const reason = prev === null ? null : prev.unit !== stage.unit ? `not comparable: ${prev.unit} → ${stage.unit}` : prev.count === null || stage.count === null ? "not comparable: a stage is unobserved" : stage.count > prev.count ? "not comparable: not a subset" : null;

    return {
      ...stage,
      dropOff: comparable ? prev!.count! - stage.count! : null,
      progressionRate: comparable && prev!.count! > 0 ? Math.round((stage.count! / prev!.count!) * 1000) / 10 : null,
      comparableNote: reason,
    };
  });
}
