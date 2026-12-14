/**
 * ScheduledInvocationBudget — the WHOLE-INVOCATION subrequest ceiling this
 * follow-up adds. Every existing local cap (DetailInspectionBudget=6,
 * ExpensiveEvaluationBudget=max 2, MAX_WEBSITE_DEAL_VERIFICATIONS_PER_TICK=2,
 * MAX_WEBSITE_CHUNKS_PER_TICK, MAX_SOURCES_PER_INVOCATION) still exists and
 * is UNCHANGED — those are useful local safeguards, but they are chosen
 * PER STAGE, independently of each other and of the OTHER stages sharing the
 * same Cloudflare Worker invocation. Adding up their own worst cases proved
 * they can jointly exceed a safe whole-invocation subrequest count even
 * though each one looks individually reasonable (the previous follow-up's
 * own audit: 2 watcher evaluations (~26-38) + 2 candidate verifications
 * (~22-28) + baseline (~9-10) already reaches ~57-76, before hub checks,
 * detail fetches, runDueSources, or manual/recovery activity are even
 * counted).
 *
 * This budget is the thing that actually closes that gap: ONE small,
 * request-scoped counter, created fresh inside handleCloudflareScheduledEvent()
 * for that ONE cron invocation only (never module-level/global state — a
 * new Worker invocation gets a brand-new instance, exactly like every other
 * per-tick budget in this codebase), threaded into every scheduled
 * subsystem that can perform significant external (Supabase/DeepSeek/
 * retailer-fetch) work. Every one of those subsystems must call
 * canReserve()/reserve() before starting a unit of work that costs real
 * subrequests — never after, and never to interrupt work already in
 * flight (same "authoritative BEFORE the fact" posture every other budget
 * in this codebase already uses).
 *
 * Whole-invocation accounting-gap follow-up: an earlier version of this
 * budget charged manual collection, the watcher's own expensive
 * evaluations, website deal verification, and runDueSources, but left the
 * watcher's OWN hub-page checks (WATCH_PAGE_CHECK_RESERVATION) and product
 * detail fetches (PRODUCT_DETAIL_FETCH_RESERVATION) completely unbudgeted —
 * meaning `used <= limit` said nothing about ACTUAL Worker subrequests,
 * since a real tick's hub/detail fetches were invisible to it. Both are now
 * charged to this SAME shared budget (see run-due-deal-watch-pages.ts's own
 * doc for exactly where), closing that gap: every currently active,
 * application-controlled external-work path this scheduled handler can take
 * is now either charged to this budget or explicitly protected by capacity
 * withheld from it (the two upfront floors) — see cloudflare-scheduled-
 * handler.ts's own doc for the complete reservation table. This is an
 * ADMISSION-CONTROL model built on conservative, audited cost estimates —
 * not a live interceptor of `fetch()`/Supabase calls, so it cannot literally
 * measure what Cloudflare will count. Treat it as a safety control with a
 * deliberate margin, not a mathematical guarantee; production telemetry
 * (the scheduledSubrequestBudget* log line) remains the authoritative signal
 * for whether the chosen numbers hold up in practice.
 *
 * Starvation-arithmetic follow-up: an earlier LIMIT of 35 left only 20 units
 * after the two floors — too little to ever admit a complete watch-page
 * check (9) + detail fetch (4) + expensive evaluation (15) = 28 in the SAME
 * tick, meaning the watcher could never actually reach DealVerifier. LIMIT
 * is now sized so that floors + one full watcher path always fits with a
 * small amount of margin left over — see the invariant test in
 * scheduled-invocation-budget.test.ts, which permanently guards against this
 * regression.
 *
 * -----------------------------------------------------------------------------
 * Platform assumption (see cloudflare-scheduled-handler.ts's own doc for the
 * full audit)
 * -----------------------------------------------------------------------------
 * wrangler.jsonc sets no `usage_model`/paid-tier override, and production's
 * own observed exhaustion point (a handful of expensive chains) is
 * consistent with Cloudflare's Workers Free 50-subrequest-per-invocation
 * ceiling, NOT the 1000-subrequest Unbound ceiling. This follow-up
 * conservatively assumes the STRICTER 50-subrequest platform limit and
 * keeps APPLICATION-controlled scheduled work below it with a deliberate
 * margin — the gap absorbs anything this audit does not explicitly account
 * for (Cloudflare/runtime-internal requests, KV/cache reads the scheduled
 * path may still touch, and estimation error in the cost table). Never
 * assumes 100% of the platform limit is available to application code, and
 * never changes the platform limit itself.
 */

export const SCHEDULED_SUBREQUEST_PLATFORM_LIMIT_ASSUMPTION = 50;

/**
 * Sized to satisfy the one non-negotiable functional requirement: floors +
 * one complete watch-page-check + detail-fetch + expensive-evaluation path
 * MUST fit in a single fresh invocation, or the watcher could never reach
 * DealVerifier at all (the exact regression this value fixes — see this
 * file's own top-of-file doc). RECOVERY_RESERVED_FLOOR(3) +
 * MONITORING_AND_SOCIAL_RESERVED_FLOOR(12) + WATCH_PAGE_CHECK_RESERVATION(9)
 * + PRODUCT_DETAIL_FETCH_RESERVATION(4) + WATCHER_EXPENSIVE_EVALUATION_
 * RESERVED_COST(15) = 43; 45 leaves 2 units of margin above that minimum
 * while still sitting 5 below the assumed 50-subrequest platform ceiling.
 * See the permanent invariant test in scheduled-invocation-budget.test.ts.
 */
export const SCHEDULED_SUBREQUEST_BUDGET_LIMIT = 45;

import { hasRequestHeadroom } from "./request-headroom";

export interface ScheduledInvocationBudget {
  readonly limit: number;
  readonly used: number;
  readonly remaining: number;
  /** True if `cost` more reserved subrequests would still fit. Never mutates state. */
  canReserve(cost: number): boolean;
  /** Reserves `cost` units if (and only if) they fit; returns whether the reservation succeeded. Never goes negative, never exceeds `limit`. */
  reserve(cost: number): boolean;
}

class ScheduledInvocationBudgetTracker implements ScheduledInvocationBudget {
  private spent = 0;

  constructor(private readonly max: number) {}

  get limit(): number {
    return this.max;
  }

  get used(): number {
    return this.spent;
  }

  get remaining(): number {
    return Math.max(0, this.max - this.spent);
  }

  canReserve(cost: number): boolean {
    // Reservations are estimates; the real request meter (when present) is the authority on what has actually been
    // spent, so a booking is also refused if the REAL count plus this cost would eat into the tail reserve.
    return this.spent + cost <= this.max && hasRequestHeadroom(cost);
  }

  reserve(cost: number): boolean {
    if (!this.canReserve(cost)) {
      return false;
    }

    this.spent += cost;

    return true;
  }
}

export function createScheduledInvocationBudget(limit: number = SCHEDULED_SUBREQUEST_BUDGET_LIMIT): ScheduledInvocationBudget {
  return new ScheduledInvocationBudgetTracker(limit);
}

// -----------------------------------------------------------------------------
// Reservation costs — conservative, audited estimates of a unit's real
// subrequest cost, never exact runtime counting (Cloudflare gives no live
// counter to read from application code; this is deterministic estimation,
// exactly like every other budget in this codebase). Each constant names
// the STAGE it reserves for; see cloudflare-scheduled-handler.ts's own doc
// for the full reservation table. `reserve()`'s own bookkeeping guarantees
// `used` itself never exceeds SCHEDULED_SUBREQUEST_BUDGET_LIMIT — that is a
// hard invariant of the tracker class above. Whether that admitted work's
// REAL subrequest cost stays under the assumed platform ceiling depends on
// these estimates holding up, which is why they are audited conservatively
// and why production telemetry, not this file, is the final authority.
// -----------------------------------------------------------------------------

/**
 * Reserved UPFRONT, before any other stage runs — recoverStaleWebsiteRuns()
 * itself is NOT gated by this budget (Part 11: "keep its semantics
 * unchanged", a self-healing safety pass should not be starved by a busy
 * tick) — this only SUBTRACTS its own conservative typical-tick cost (one
 * query, plus at most a couple of genuine recoveries — a tick recovering
 * many stale runs simultaneously is itself a rare, already-abnormal event)
 * from what later stages are allowed to spend.
 */
export const RECOVERY_RESERVED_FLOOR = 3;

/**
 * Reserved UPFRONT, before any other stage runs — recordSchedulerTick() and
 * processDueSocialPosts() are NEVER gated by this budget (Part 8: tick
 * health telemetry must never itself fail from subrequest exhaustion). Sized
 * against their own TYPICAL-tick cost: recordSchedulerTick() (loadScheduler-
 * HealthState 1 + upsertSchedulerHealthState 1 + recordStuckRunsFromTick ~1)
 * ≈ 3, plus processDueSocialPosts' own baseline (recoverStalePublishingPosts
 * 1 + loadDueSocialPostCandidates 1) ≈ 2, plus a modest few (not the full
 * SOCIAL_PUBLISHING_BATCH_SIZE=5) posts actually publishing (each ~3-4:
 * claim + platform API call + result write) ≈ 7. A tick where ALL 5 batch
 * slots publish simultaneously AND every other stage is also maximally busy
 * is a disclosed, low-severity residual risk (social-publishing failures are
 * isolated per-item and non-safety-critical, unlike a DeepSeek/DB write) —
 * see cloudflare-scheduled-handler.ts's own doc for the full audit.
 */
export const MONITORING_AND_SOCIAL_RESERVED_FLOOR = 12;

/**
 * One manual-collection chunk (run-queued-manual-collections.ts). PROVEN
 * bounded, not estimated: every queued row is `source_type = 'web-crawl'`
 * (the only chunked adapter — run-source.ts's own "only the dynamic
 * web-crawl path ever reports chunked: true"), and that adapter's own
 * `load()` is hard-capped to MAX_WEBSITE_PAGES_PER_CHUNK=5 external page
 * fetches per chunk (src/ingestion/adapters/web-crawl/configuration.ts). Per
 * chunk: loadMarketplaceIds(1) + loadCategoryIds(1) + one merchant resolve
 * (1, cached per merchant for the rest of the chunk) + claim(1) + finish(1)
 * ≈ 5 flat, plus 5 pages x (fetch 1 + persistListing select+update 2) ≈ 15
 * for the STEADY-STATE case (an already-known catalog being re-observed,
 * the common case for a resumed multi-chunk collection) ≈ 20 total. A
 * chunk that happens to discover several BRAND-NEW products (a full insert
 * path, up to 4 each) can cost modestly more (~28-30) — a disclosed,
 * bounded (never AI-scale, never unbounded) residual risk.
 */
export const MANUAL_COLLECTION_CHUNK_RESERVED_COST = 20;

/** One watcher expensive evaluation (persist + eligibility + DeepSeek + AI-state save + possible VERIFIED deal-row write) — matches the ~13-19 worst-case audited in website-candidate.ts's own doc, rounded up. Deliberately EXCLUDES the detail-page fetch itself — see WATCH_PAGE_CHECK_RESERVATION/PRODUCT_DETAIL_FETCH_RESERVATION below, which charge that separately; the original audit this number is based on never included the fetch in the first place, so there is no double-count to remove. */
export const WATCHER_EXPENSIVE_EVALUATION_RESERVED_COST = 15;

/** One due-candidate re-verification + DealJudge lifecycle (verify-website-candidate.ts) — matches the ~11-14 worst-case audited there, rounded up. This ALREADY includes its own fresh product-page re-fetch (a fundamentally different call site from the watcher's detail fetch below, never shared/double-counted). */
export const WEBSITE_DEAL_VERIFICATION_RESERVED_COST = 15;

/**
 * Whole-invocation accounting-gap follow-up: one due watch (deal/sale/
 * clearance) page CHECK — checkDealWatchPage()'s own hub-page fetch plus its
 * normal per-target Supabase bookkeeping (loadWatchSnapshot/
 * saveWatchSnapshot/loadProductUrlsDiscoveredFrom/loadKnownProductUrls/
 * loadKnownDiscountPercents/registerNewProductLinks/saveKnownDiscountPercents,
 * per that module's own code), plus processOneWatchTarget's own per-target
 * (never per-product) loadDealHubProductRecheckCandidates +
 * loadKnownListingPrices reads. Audited against the TYPICAL "changed" case
 * (one delta type dominant, not all three of new/price-changed/discount-
 * changed superimposed on the same check, which is a rarer compound case
 * treated the same way as the other floors' own pathological-case
 * disclosures above) — see run-due-deal-watch-pages.ts's own doc for exactly
 * where this is reserved (BEFORE processOneWatchTarget() is ever called for
 * a due target, never per-product).
 */
export const WATCH_PAGE_CHECK_RESERVATION = 9;

/**
 * Whole-invocation accounting-gap follow-up: one product DETAIL fetch
 * (inspectCandidateProductPage(), one external retailer subrequest) plus
 * the deterministic cleanup that can immediately follow a fetch that turns
 * out NOT to qualify — expireNonQualifyingWebsiteDeal() (findListingIdByProductUrl
 * + findExistingDeal + expireDeal, up to 3 more) — process-watch-target.ts's
 * own filter-fail branch. A fetch that DOES qualify instead proceeds to the
 * SEPARATELY-reserved WATCHER_EXPENSIVE_EVALUATION_RESERVED_COST, so there
 * is no double charge either way: this reservation only ever covers "the
 * fetch, plus whichever of the two possible immediate follow-ups is
 * cheaper" — reserved as the more expensive of the two (the deterministic
 * expire path) since the reservation must be made BEFORE either branch is
 * known. See detail-inspection-budget.ts's own DetailInspectionBudget
 * (CPU/fetch-count-only) for the SEPARATE local cap this composes with.
 */
export const PRODUCT_DETAIL_FETCH_RESERVATION = 4;

/**
 * One recurring (Shopee/Lazada/TikTok/feed) source run via runRegisteredSource()
 * -> runIngestion() — a MINIMUM viable admission threshold, not a hard
 * ceiling on that source's own real cost: a real marketplace catalog sync
 * can legitimately fan out well beyond this once STARTED (identical, pre-
 * existing posture to WATCHER_WORK_BUDGET_MS/WEBSITE_WORK_BUDGET_MS — a
 * budget that gates STARTS, never interrupts work already in flight).
 * Ingestion semantics are explicitly out of scope for this follow-up; this
 * only prevents STARTING a brand-new source's run on a tick that clearly
 * cannot afford even its minimum viable cost.
 */
export const RUN_DUE_SOURCE_RESERVED_COST = 12;
