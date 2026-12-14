/**
 * Cloudflare scheduled-trigger adapter — the thinnest possible integration
 * point for the Cloudflare Cron Trigger.
 *
 * Wired into the deployed Worker via worker/index.ts, whose `scheduled`
 * export calls runScheduledTick() (run-scheduled-tick.ts), which in turn
 * calls handleCloudflareScheduledEvent() below inside `ctx.waitUntil()`. See
 * worker/index.ts for the actual Worker entry and wrangler.jsonc for the
 * `triggers.crons` schedule (every minute — see that file's own comment
 * for why, and src/operations/scheduler/config.ts's
 * RECOMMENDED_SCHEDULER_TRIGGER_MINUTES for the "waking often ≠ every
 * source runs often" reminder).
 *
 * No `@cloudflare/workers-types` types are imported here on purpose — that
 * package is not installed, and this module does not need Cloudflare's
 * runtime types to do its job: it takes no parameters from the triggering
 * event at all.
 *
 * -----------------------------------------------------------------------------
 * CPU-limit hardening: three tick kinds, ONE meaningful workload per tick
 * -----------------------------------------------------------------------------
 * Production symptom: almost every `* * * * *` tick ended in "Exceeded CPU Limit" right after `[cron-before-watcher]`,
 * so the late optional passes (Smart Discovery planner, Market Intelligence) were never reached
 * (market_price_observations stayed empty). The old standard tick ran EVERY pass on EVERY minute — including the
 * Shopee refresh-queue scan (marketplace + listings + deals + clicks + state reads and JS aggregation) — and put
 * Market Intelligence LAST, behind a shared budget the watcher passes could already have spent.
 *
 *   dedicated   a Shopee acquisition is due → run only that source and return (unchanged, fully isolated).
 *   background  tick-policy.ts selected one slotted workload (planner / intelligence / maintenance / refresh enqueue)
 *               → recovery + that ONE workload + preloaded due-sources + health. The watcher family and the queued
 *               manual collections wait one minute: they are due-driven and simply picked up next tick.
 *   foreground  every other minute → recovery, queued manual work, watcher, Tier 3 fallback, website verification,
 *               preloaded due-sources, health. Each pass is one bounded "what is due" read when idle.
 *
 * Every phase logs one `[cron-phase]` line (cron-phase.ts) with its request-meter delta so `wrangler tail` shows where
 * requests go. The legacy "Ordering" notes below describe the foreground order, which is unchanged.
 *
 * -----------------------------------------------------------------------------
 * Ordering — reprioritized to wire in the continuous deal watcher
 * -----------------------------------------------------------------------------
 * recover stale jobs (recoverStaleWebsiteRuns) -> process queued/manual
 * work (runQueuedManualCollections) -> run due deal-watch pages
 * (runDueDealWatchPages) -> due website deal candidate verification
 * (runDueWebsiteDealVerifications, Step 1 Part 31) -> existing recurring
 * scheduled-source processing (runDueSources) -> social publishing
 * execution (processDueSocialPosts).
 *
 * runDueWebsiteDealVerifications() runs immediately after the watcher pass
 * that creates candidates, and before runDueSources()/social — a candidate
 * must independently re-verify (and, when it qualifies, be judged) before
 * there is anything for the social pipeline to publish. Its own per-tick
 * work is small and bounded (MAX_WEBSITE_DEAL_VERIFICATIONS_PER_TICK /
 * WEBSITE_DEAL_VERIFICATION_WORK_BUDGET_MS, config.ts), so it never
 * meaningfully delays the rest of the same invocation.
 *
 * runDueSources() — previously first — now runs AFTER the watcher pass:
 * the watcher's own per-tick work is deliberately tiny and bounded
 * (MAX_WATCH_PAGES_PER_TICK / WATCHER_WORK_BUDGET_MS, config.ts) and this
 * tick now fires every minute, so giving it a consistent, early share of
 * every single invocation's time is what actually lets its 60-second
 * check interval be met in practice; runDueSources' own recurring-source
 * scan (bounded by MAX_SOURCES_PER_INVOCATION) still runs every tick
 * exactly as before, just later in the same invocation. Recovery and
 * queued/manual work stay first, unchanged, since both can unblock a
 * stuck run that the later passes might otherwise skip. Social publishing
 * stays last, unchanged: deals must already be evaluated/activated before
 * there is anything meaningful to publish about.
 *
 * All five passes are awaited in sequence (never concurrently — this
 * Worker invocation has one shared execution-time budget), and each is
 * best-effort from this function's own point of view: every pass is
 * documented to never throw and is still wrapped in its own try/catch here
 * as defense-in-depth, so a failure in any one can never prevent the
 * others' own results from being recorded/returned ("one subsystem
 * failure must not prevent the others from running").
 *
 * -----------------------------------------------------------------------------
 * Website (web-crawl) retailers: exactly ONE automatic acquisition path
 * -----------------------------------------------------------------------------
 * runDueDealWatchPages() + runDueWebsiteDealVerifications() ARE that one
 * automatic path for `source_type = 'web-crawl'` sources — driven entirely
 * by `discovered_pages` rows a prior scanRetailerForDeals (AI Retailer
 * Scout) run already registered as `page_type = 'sale'`. runDueSources(),
 * below, deliberately EXCLUDES every web-crawl source from its own
 * recurring catalogue-collector pass (see that module's own doc) — the old
 * catalogue-wide collector it still drives for every other source type
 * remains reachable for a website retailer ONLY through an explicit admin
 * action (Advanced -> Manual Collect Products -> runQueuedManualCollections(),
 * already awaited above), never automatically and never through this
 * function's own runDueSources() call.
 *
 * -----------------------------------------------------------------------------
 * Whole-invocation subrequest budget (subrequest-exhaustion hardening,
 * whole-invocation follow-up)
 * -----------------------------------------------------------------------------
 * The prior follow-up gave the watcher (ExpensiveEvaluationBudget) and the
 * website-deal-verification pass (MAX_WEBSITE_DEAL_VERIFICATIONS_PER_TICK)
 * their own INDEPENDENT per-tick caps. Auditing their own worst cases
 * together (see scheduled-invocation-budget.ts's own doc) proved those two
 * caps ALONE can already reach ~57-76 subrequests in one invocation — before
 * hub checks, detail fetches, runDueSources, or manual/recovery activity are
 * even counted. Independent per-stage limits reduce risk but do not, by
 * themselves, keep the WHOLE invocation's admitted work under one shared
 * ceiling.
 *
 * ONE ScheduledInvocationBudget (createScheduledInvocationBudget(), a
 * request-scoped counter — created fresh right here, every invocation, NEVER
 * module-level/global state) closes that gap. Its own `reserve()` refuses
 * once `used + cost` would exceed its `limit` — by that invariant, the sum
 * of every reservation any stage below is EVER able to make can never
 * exceed SCHEDULED_SUBREQUEST_BUDGET_LIMIT, regardless of how many stages
 * compete for it or in what order. This is a hard guarantee about the
 * ACCOUNTING (the numbers this code tracks), not a live measurement of
 * Cloudflare's own subrequest counter — the reservation COSTS themselves
 * are conservative, audited estimates (see scheduled-invocation-budget.ts's
 * own doc for how each was derived), not exact per-call counting. All
 * currently active major scheduled work paths are admission-bounded with a
 * conservative safety margin below the assumed platform ceiling; the
 * scheduledSubrequestBudget* log line below is production telemetry and
 * remains the authoritative signal for whether that margin holds up in
 * practice.
 *
 * Two floors are reserved IMMEDIATELY, before any stage runs, and are never
 * given back: RECOVERY_RESERVED_FLOOR (recoverStaleWebsiteRuns() itself
 * stays UNGATED — a self-healing pass must not be starved by a busy tick —
 * this only withholds its own small typical cost from everyone else) and
 * MONITORING_AND_SOCIAL_RESERVED_FLOOR (recordSchedulerTick() and
 * processDueSocialPosts() likewise stay UNGATED — tick-health telemetry
 * must never itself fail from subrequest exhaustion — this withholds their
 * own small audited cost). Every OTHER stage below (queued manual
 * collections, the watcher's own hub-page checks/detail fetches/expensive
 * evaluations, website deal verification, runDueSources) draws from what
 * remains and MUST check `canReserve()` before starting a unit of work,
 * deferring cleanly (dealEvaluationsDeferred++/detailInspectionsDeferred++,
 * "not_due", a candidate left due for next tick — never AI_UNAVAILABLE/
 * failed/invalid/expired) when it does not fit. See each pass's own module
 * doc for exactly where its check lives.
 *
 * -----------------------------------------------------------------------------
 * Starvation-arithmetic follow-up: at least one complete watcher path fits
 * -----------------------------------------------------------------------------
 * A prior LIMIT of 35 left only 20 units after the two floors — never
 * enough for a full watch-page-check (9) + detail-fetch (4) + expensive-
 * evaluation (15) = 28 in one tick, so the watcher could never actually
 * reach DealVerifier: safe, but useless. SCHEDULED_SUBREQUEST_BUDGET_LIMIT
 * is now sized (see its own doc) so RECOVERY_RESERVED_FLOOR +
 * MONITORING_AND_SOCIAL_RESERVED_FLOOR + WATCH_PAGE_CHECK_RESERVATION +
 * PRODUCT_DETAIL_FETCH_RESERVATION + WATCHER_EXPENSIVE_EVALUATION_RESERVED_COST
 * always fits with a small margin left over — permanently guarded by an
 * invariant test in scheduled-invocation-budget.test.ts. A second qualifying
 * product in the SAME tick is expected to defer to the next one — the
 * existing candidate >=60s independent-re-verification rule already makes
 * "watcher reaches Verifier this tick, candidate reaches Judge next tick"
 * the natural, accepted throughput shape; forcing both AI stages into one
 * invocation was never a requirement.
 */

import "server-only";

import { runDueDealWatchPages } from "./run-due-deal-watch-pages";
import { runDueProductFallbackTargets } from "./run-due-product-fallback-targets";
import { runDueWebsiteDealVerifications } from "./run-due-website-deal-verifications";
import { formatDealWatchTickSummaryLine } from "./deal-watch-log-summary";
import { formatWebsiteDealVerificationTickSummaryLine } from "./website-deal-verification-log-summary";
import { formatSchedulerSummaryLine } from "./log-summary";
import { recoverStaleWebsiteRuns } from "./recover-stale-website-runs";
import { runDiscoveryPlanning } from "./run-discovery-planning";
import { runIntelligenceMaintenance } from "./run-intelligence-maintenance";
import { runMarketIntelligence } from "./run-market-intelligence";
import { findDueDedicatedSource, loadCandidateSources, runDedicatedSource, runDueSources, type CandidateSourceRow } from "./run-due-sources";
import { runQueuedManualCollections } from "./run-queued-manual-collections";
import {
  createScheduledInvocationBudget,
  MONITORING_AND_SOCIAL_RESERVED_FLOOR,
  RECOVERY_RESERVED_FLOOR,
  type ScheduledInvocationBudget,
} from "./scheduled-invocation-budget";
import { formatCronTickLine, logPhaseSkippedForHeadroom, runCronPhase } from "./cron-phase";
import { actualRequests, hasRequestHeadroom, HARD_REQUEST_CEILING, SKIPPED_REQUEST_HEADROOM, TAIL_RESERVE } from "./request-headroom";
import { selectBackgroundWorkload, type BackgroundWorkload } from "./tick-policy";
import { recordSchedulerTick } from "@/operations/monitoring/scheduler-tick-recorder";
import { getRequestMeter, runWithScheduledEnvelope } from "@/lib/observability/request-meter";
import { flushRetailerFetchUsage } from "@/lib/observability/usage-events";
import { enqueueDueShopeeRefreshes } from "@/shopee/refresh-queue";
import { isMarketingPlannerDue } from "@/marketing/schedule-gate";
import { MARKETING, MARKETING_PLANNER_REQUEST_COST } from "@/marketing/config";
import { isSocialPublishingEnabled } from "@/social/publishing/feature-flag";
import { processDueSocialPosts } from "@/social/publishing/outbox-service";

/** Foreground-only passes, listed for the `skipped=` diagnostic of a background tick. */
const FOREGROUND_ONLY_PASSES = ["queued-collections", "watcher", "product-fallback", "website-verification"] as const;
/** Every slotted workload, listed for the `skipped=` diagnostic of a foreground tick. */
const BACKGROUND_WORKLOADS: readonly BackgroundWorkload[] = ["discovery-planner", "market-intelligence", "intelligence-maintenance", "shopee-refresh-enqueue"];

/**
 * Request metering for scheduled work. The whole invocation runs inside ONE per-invocation request meter
 * (runWithScheduledEnvelope: 42, no pre-scope overhead — a cron event has no edge proxy/requireAdmin), so every
 * Supabase/Apify/Tavily/DeepSeek/retailer request the tick makes is counted by the same canonical
 * `meteredFetch` the admin Run Now path uses. Counting alone refuses nothing; enforcement starts only when a
 * flow arms the meter (the Shopee adapter does, after proving the meter is observing).
 *
 * DEDICATED TICKS: a source in DEDICATED_INVOCATION_SOURCE_SLUGS (config.ts) is sized to use most of the 42
 * envelope on its own, so it cannot share an invocation with the watcher/verification/social passes. The
 * candidate list is loaded FIRST (the same single query runDueSources would have made); when such a source is
 * due, this invocation runs only that source and returns. Every other pass simply runs on the next
 * minute's tick (the cron fires every minute). recordSchedulerTick/social are skipped on that one tick so
 * nothing but the source's own, already-reserved work can touch the envelope.
 *
 * `now` is injectable so the slot policy is testable; the Worker always uses the real clock.
 */
export async function handleCloudflareScheduledEvent(now: Date = new Date()): Promise<void> {
  await runWithScheduledEnvelope(async () => {
    const startedAt = Date.now();
    const candidates = await runCronPhase("due-source-check", () => loadCandidateSources(now));
    const dedicated = candidates ? findDueDedicatedSource(candidates, now) : null;

    if (dedicated) {
      await runCronPhase("shopee-dedicated", () => runDedicatedTick(dedicated, now));
      console.log(formatCronTickLine({ kind: "dedicated", workload: "shopee-acquisition", skipped: ["everything-else"], elapsedMs: Date.now() - startedAt, requests: getRequestMeter()?.count ?? null }));

      return;
    }

    await runStandardTick(candidates, now, startedAt);
  });
}

async function runDedicatedTick(source: CandidateSourceRow, now: Date): Promise<void> {
  const result = await runDedicatedSource(source, now);
  const meter = getRequestMeter();

  if (result.status === "ok") {
    console.log(`[scheduler] dedicated tick: ${formatSchedulerSummaryLine(result.summary)}`);
  }

  console.log(
    `[scheduler] dedicated tick source=${source.slug} externalSubrequests=${meter?.count ?? "unmetered"} limit=${meter?.limit ?? "n/a"} armed=${meter?.armed ?? false}`
  );
}

/** Runs one best-effort pass inside a phase log; a throw is logged (fixed text + Error#message) and swallowed — one failure never blocks the rest. */
async function bestEffort<T>(
  phase: string,
  failureMessage: string,
  fn: () => Promise<T>,
  classify?: (value: T) => "ok" | typeof SKIPPED_REQUEST_HEADROOM
): Promise<T | undefined> {
  try {
    return await runCronPhase(phase, fn, classify);
  } catch (error) {
    console.error(failureMessage, error);

    return undefined;
  }
}

async function runStandardTick(candidates: CandidateSourceRow[] | null, now: Date, startedAt: number): Promise<void> {
  // Pre-watcher-CPU diagnosis (kept): timestamp for the [cron-before-watcher] marker. Diagnostic only.
  const invocationStartedAt = startedAt;

  // Whole-invocation subrequest budget — see this module's own doc above.
  // Created fresh for THIS invocation only; the two floors are reserved
  // before any stage below ever runs.
  const scheduledBudget = createScheduledInvocationBudget();

  scheduledBudget.reserve(RECOVERY_RESERVED_FLOOR);
  scheduledBudget.reserve(MONITORING_AND_SOCIAL_RESERVED_FLOOR);

  // HARD CEILING (request-headroom.ts): the reservation budget above is an estimate, the meter is the truth. Arm it so
  // the 43rd REAL request of this invocation is refused (never sent) as a last-resort backstop, and keep the tail
  // reserve out of reach of every optional gate. Admission checks below stop optional work well before that.
  const meter = getRequestMeter();

  meter?.arm();
  meter?.setMandatoryReserve(TAIL_RESERVE);

  // ONE deterministic decision, made from the clock alone before any query (tick-policy.ts).
  const workload = selectBackgroundWorkload(now);
  const kind = workload ? "background" : "foreground";

  // Stale-run recovery stays on EVERY tick (unchanged semantics, one bounded read): a self-healing pass must not wait.
  await bestEffort("stale-recovery", "[scheduler] stale website run recovery pass threw unexpectedly:", async () => {
    const recoveryResult = await recoverStaleWebsiteRuns();

    if (recoveryResult.status === "ok" && recoveryResult.summary.recovered > 0) {
      console.log(
        `Cheapskit stale website run recovery: checked=${recoveryResult.summary.checked} recovered=${recoveryResult.summary.recovered}`
      );
    } else if (recoveryResult.status === "error") {
      console.error("[scheduler] stale website run recovery pass failed to load candidates.");
    }
  });

  let skippedForHeadroom: string[] = [];

  if (workload === null) {
    skippedForHeadroom = await runForegroundPasses(scheduledBudget, invocationStartedAt);
  } else {
    await runBackgroundWorkload(workload, now, scheduledBudget);
  }

  const result = await runCronPhase("due-sources", () => runDueSources(now, scheduledBudget, candidates ?? undefined));

  // recordSchedulerTick/processDueSocialPosts are NEVER gated by
  // scheduledBudget — their own small audited cost was already withheld
  // from every earlier stage via MONITORING_AND_SOCIAL_RESERVED_FLOOR above.
  await runCronPhase("scheduler-health", () => recordSchedulerTick(result));

  // Social is a no-op (zero requests) while SOCIAL_PUBLISHING_ENABLED is off; when on it needs a stale-recovery write and a
  // due read, so it is admitted only if those two fit under the hard ceiling with the usage flush's one still free.
  if (!isSocialPublishingEnabled()) {
    // Disabled: no DB/network access at all. Manual posting and the admin UI never go through this scheduled pass.
    console.log("[social] skipped publishing_disabled requests=0");
  } else if (hasRequestHeadroom(2, 1)) {
    await bestEffort("social", "[scheduler] social publishing pass threw unexpectedly:", () => processDueSocialPosts());
  } else {
    logPhaseSkippedForHeadroom("social");
    skippedForHeadroom.push("social");
  }

  // Stage 12 marketing planner: OPT-IN (MARKETING_PLANNER_SCHEDULED=true; unset = zero requests), foreground ticks only, at most
  // twice an hour on minutes no background slot uses, and admitted only if its worst case fits under the hard ceiling
  // with the usage flush's request still free. It only creates review-ready candidates — it never publishes.
  if (workload === null && isMarketingPlannerDue(now)) {
    if (hasRequestHeadroom(MARKETING_PLANNER_REQUEST_COST, 1)) {
      await bestEffort("marketing", "[scheduler] marketing planner pass threw unexpectedly:", async () => {
        const { runMarketingPlanner } = await import("@/marketing/planner-service");

        await runMarketingPlanner({ now, maxCreate: MARKETING.PLANNER_MAX_CREATE_SCHEDULED });
      });
    } else {
      logPhaseSkippedForHeadroom("marketing");
      skippedForHeadroom.push("marketing");
    }
  }

  // End-of-run flush (task Part G section 3: "prefer an explicit end-of-run
  // flush" — this tick's watcher/discovery/verification passes above are
  // the ONLY things that call safeFetchText, so this is their natural
  // lifecycle boundary). Purely additive observability: never throws,
  // never awaited by anything that could delay the tick's own completion
  // signal, and does nothing at all beyond this one bounded flush attempt
  // — no change to scheduler cadence/budgets/discovery behavior.
  // The flush is one bulk insert; if even that does not fit, the in-memory buckets are simply kept/dropped with the isolate.
  if (hasRequestHeadroom(1, 0)) {
    await bestEffort("usage-flush", "[scheduler] retailer-fetch usage flush threw unexpectedly:", () => flushRetailerFetchUsage());
  } else {
    logPhaseSkippedForHeadroom("usage-flush");
    skippedForHeadroom.push("usage-flush");
  }

  // One concise end-of-tick line — never per-stage, never per-item. reservedBudget = estimates, actualRequests = traffic.
  const actual = actualRequests();

  console.log(
    `[scheduler] reservedBudget=${scheduledBudget.used}/${scheduledBudget.limit} (reservations, not traffic) ` +
      `actualRequests=${actual ?? "unmetered"} hardLimit=${HARD_REQUEST_CEILING} actualRemaining=${actual === null ? "n/a" : Math.max(0, HARD_REQUEST_CEILING - actual)} ` +
      `withinHardLimit=${actual === null ? "unknown" : actual <= HARD_REQUEST_CEILING}`
  );
  console.log(
    formatCronTickLine({
      kind,
      workload,
      skipped: [
        ...(workload === null ? BACKGROUND_WORKLOADS : [...FOREGROUND_ONLY_PASSES, ...BACKGROUND_WORKLOADS.filter((name) => name !== workload)]),
        ...skippedForHeadroom.map((phase) => `${phase}(${SKIPPED_REQUEST_HEADROOM})`),
      ],
      elapsedMs: Date.now() - startedAt,
      requests: actual,
      reservedBudget: scheduledBudget.used,
    })
  );

  if (result.status === "error") {
    console.error("[scheduler] Cheapskit scheduler invocation failed to load candidate sources.");

    return;
  }

  console.log(formatSchedulerSummaryLine(result.summary));
}

/** The ordinary minute: queued manual work, the due-driven watcher family. Nothing here is a scan — each pass first asks "what is due?". */
async function runForegroundPasses(scheduledBudget: ScheduledInvocationBudget, invocationStartedAt: number): Promise<string[]> {
  const skippedForHeadroom: string[] = [];

  // Each optional phase needs at least its own idle read above the tail reserve, judged on the REAL request count.
  const admit = (phase: string): boolean => {
    if (hasRequestHeadroom(1)) {
      return true;
    }

    logPhaseSkippedForHeadroom(phase);
    skippedForHeadroom.push(phase);

    return false;
  };

  if (admit("queued-collections")) await bestEffort("queued-collections", "[scheduler] queued manual collection pass threw unexpectedly:", async () => {
    const queuedResult = await runQueuedManualCollections(scheduledBudget);

    if (queuedResult.status === "ok" && queuedResult.summary.checked > 0) {
      console.log(
        `Cheapskit queued manual collections: checked=${queuedResult.summary.checked} claimed=${queuedResult.summary.claimed} ` +
          `succeeded=${queuedResult.summary.succeeded} failed=${queuedResult.summary.failed} ` +
          `cancelled=${queuedResult.summary.cancelled} errors=${queuedResult.summary.errors}`
      );
    } else if (queuedResult.status === "error") {
      console.error("[scheduler] queued manual collection pass failed to load requests.");
    }
  });

  console.log(
    `[cron-before-watcher] elapsedMs=${Date.now() - invocationStartedAt} reservedBudget=${scheduledBudget.used} actualRequests=${actualRequests() ?? "unmetered"}`
  );

  if (admit("watcher")) await bestEffort("watcher", "[scheduler] deal watcher pass threw unexpectedly:", async () => {
    const watchResult = await runDueDealWatchPages(new Date(), scheduledBudget);

    if (watchResult.status === "ok" && watchResult.summary.checked > 0) {
      console.log(formatDealWatchTickSummaryLine(watchResult.summary));
    } else if (watchResult.status === "error") {
      console.error("[scheduler] deal watcher pass failed to load due watch targets.");
    }
  });

  if (admit("product-fallback")) await bestEffort("product-fallback", "[scheduler] product fallback (Tier 3) pass threw unexpectedly:", async () => {
    // Generic Website Retailer discovery, Tier 3 (task Part A) — a
    // separate, additive pass for retailers with no deal hub/catalog page
    // but a usable product sitemap. Deliberately runs AFTER the Tier 1/2
    // hub pass (never competes with it for the same tick's early budget
    // headroom) and uses its own small, LOCAL budgets rather than the
    // shared scheduledBudget — see that module's own doc for why.
    const productFallbackResult = await runDueProductFallbackTargets(new Date());

    if (productFallbackResult.status === "ok" && (productFallbackResult.summary.deferredForHeadroom ?? 0) > 0) {
      console.log(`[product-fallback] deferredForHeadroom=${productFallbackResult.summary.deferredForHeadroom} (candidates stay due for a later tick)`);
    }

    if (productFallbackResult.status === "ok" && productFallbackResult.summary.checked > 0) {
      console.log(
        `[product-fallback] checked=${productFallbackResult.summary.checked} ` +
          `candidatesInspected=${productFallbackResult.summary.candidatesInspected} ` +
          `filteredOut=${productFallbackResult.summary.candidatesFilteredOut} ` +
          `dealCandidatesCreated=${productFallbackResult.summary.dealCandidatesCreated} ` +
          `dealsExpired=${productFallbackResult.summary.dealsExpired}`
      );
    }

    return productFallbackResult;
  }, (result) => (result.status === "ok" && result.summary.checked === 0 && (result.summary.deferredForHeadroom ?? 0) > 0 ? SKIPPED_REQUEST_HEADROOM : "ok"));

  if (admit("website-verification")) await bestEffort("website-verification", "[scheduler] website deal verification pass threw unexpectedly:", async () => {
    const verificationResult = await runDueWebsiteDealVerifications(scheduledBudget);

    if (verificationResult.status === "ok" && verificationResult.summary.checked > 0) {
      console.log(formatWebsiteDealVerificationTickSummaryLine(verificationResult.summary));
    }
  });

  return skippedForHeadroom;
}

/** Exactly ONE slotted workload (tick-policy.ts), never two. Each one's own gates (disabled flag, budget, request meter) still apply. */
async function runBackgroundWorkload(workload: BackgroundWorkload, now: Date, scheduledBudget: ScheduledInvocationBudget): Promise<void> {
  switch (workload) {
    case "discovery-planner":
      await bestEffort("discovery-planner", "[scheduler] discovery planning pass threw unexpectedly:", async () => {
        // Smart Discovery: plan the next scheduled Shopee search target. Runs on a normal tick with headroom, never
        // inside the dedicated Shopee acquisition invocation. A valid existing plan is one read and a return.
        const planning = await runDiscoveryPlanning(now, scheduledBudget);

        if (planning.status === "done" && planning.plan.status !== "already_planned") {
          console.log(`[discovery] planning pass: ${planning.plan.status}`);
        }
      });

      return;

    case "market-intelligence":
      // Price & Market Intelligence: refresh persisted observations for ONE product. Its slot is a background tick, so
      // the watcher family has not spent the shared budget before it. Metered and fail-closed inside the pass.
      await bestEffort("market-intelligence", "[scheduler] market intelligence pass threw unexpectedly:", () => runMarketIntelligence(now, scheduledBudget));

      return;

    case "intelligence-maintenance":
      await bestEffort("intelligence-maintenance", "[scheduler] intelligence maintenance pass threw unexpectedly:", () => runIntelligenceMaintenance(now, scheduledBudget));

      return;

    case "shopee-refresh-enqueue":
      await bestEffort("shopee-refresh-enqueue", "[scheduler] Shopee refresh enqueue pass threw unexpectedly:", async () => {
        // Shopee Priority Refresh Scheduler (task Part H) — DB-only: decides which Shopee listings are due and enqueues a
        // bounded batch for the browser extension. Never fetches Shopee, never calls DeepSeek/Tavily, so it reserves
        // nothing from scheduledBudget (that budget bounds outbound HTTP subrequests — this pass makes none). It scans
        // listings/deals/clicks, which is why it now has a 15-minute slot instead of running every minute.
        const shopeeRefreshResult = await enqueueDueShopeeRefreshes(now);

        if (shopeeRefreshResult.status === "schema_missing") {
          console.log("[shopee-refresh] skipped capability_unavailable");
        }

        if (shopeeRefreshResult.status === "ok" && (shopeeRefreshResult.enqueuedCount > 0 || shopeeRefreshResult.escalatedCount > 0)) {
          console.log(
            `[shopee-refresh] due=${shopeeRefreshResult.dueCount} enqueued=${shopeeRefreshResult.enqueuedCount} newRows=${shopeeRefreshResult.newRowsCreated} escalated=${shopeeRefreshResult.escalatedCount}`
          );
        }
      });

      return;

    default: {
      const exhaustive: never = workload;

      throw new Error(`Unhandled background workload: ${String(exhaustive)}`);
    }
  }
}
