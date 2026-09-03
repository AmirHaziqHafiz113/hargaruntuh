/**
 * The ONE place every Retailer Scout limit is defined (Part E/H/I) — mirrors
 * discovery/config.ts's own "one budget module" convention.
 */

/** Hard ceiling on candidate pages sent to DeepSeek in one Scout run (Part E). */
export const MAX_AI_SCOUT_CANDIDATES = 20;

/**
 * Explicit ceiling on how many candidates actually get an evidence FETCH in
 * one Scout run (Step 0 Part 5, subrequest-budget hardening) — independent
 * of, and always <= MAX_AI_SCOUT_CANDIDATES. prefilterScoutCandidates has
 * already ranked candidates by how likely they are to be a real deal hub
 * (page_type='sale' first, then 'category', then everything else) BEFORE
 * this cap is applied, so this budget is always spent on the
 * highest-priority candidates first; anything beyond it is deferred to a
 * future Scan Now/rescan (never dropped permanently — see run-retailer-
 * scout.ts's candidatesDeferred).
 *
 * Chosen from the real subrequest budget one "Scan Now" invocation must fit
 * inside: bounded site discovery (discovery/config.ts's
 * DEFAULT_DISCOVERY_LIMITS.maxRequestsPerRun) already spends up to 40 of its
 * own outbound requests before Scout even starts, on a Cloudflare Workers
 * platform whose default (Bundled) usage model caps ONE invocation at 50
 * subrequests total. A separate, uncapped-at-20 evidence-fetch budget
 * layered on top of a near-worst-case discovery run would already risk that
 * ceiling on its own, before Scout's own (now O(1)) database writes. 12
 * leaves headroom for a worst-case discovery run plus the DeepSeek call
 * itself plus the bulk registration's two DB round trips, while still
 * covering every real observed retailer scan (most sites yield well under
 * 12 genuine deal-hub candidates per scan).
 */
export const MAX_AI_SCOUT_EVIDENCE_FETCHES = 12;

/**
 * Reserved out of whatever shared RetailerScanBudget (src/operations/
 * retailers/scan-budget.ts) remains once discovery has finished, BEFORE
 * spending any of it on evidence fetches: 1 DeepSeek call + 1 bulk
 * watch-target existence read + 1 bulk upsert (upsertVerifiedWatchTargets
 * always does at most those two DB round trips regardless of batch size —
 * see repository.ts). This guarantees the codebase can never reach a state
 * where DeepSeek succeeds but the shared budget has nothing left for watch
 * registration: run-retailer-scout.ts subtracts this BEFORE computing how
 * many evidence fetches it can afford, so by construction at least this
 * many requests are always still available once evidence fetching is done.
 */
export const RESERVED_FOR_DEEPSEEK_AND_REGISTRATION = 3;

/** Sample arrays in the evidence sent to AI are capped at this length (Part E). */
export const MAX_SAMPLE_PRODUCT_TITLES = 5;
export const MAX_SAMPLE_DISCOUNTS = 5;

/** Bounded string lengths — never an unbounded page title/reason reaching AI input or admin display. */
export const MAX_PAGE_TITLE_LENGTH = 200;
export const MAX_SCOUT_REASON_LENGTH = 240;

/**
 * Minimum DeepSeek confidence required, ON TOP OF the deterministic
 * assessDealWatchTarget gate, before a WATCH verdict is allowed to register
 * a watch target (Part H). Env-overridable so this can be tuned without a
 * code change; never read directly by anything outside
 * run-retailer-scout.ts.
 *
 * Lowered from 75 to 70 (Step 0, Part 4): a real ASUS /my/ scan produced
 * several legitimate `WATCH — 70%` verdicts that a 75 floor rejected before
 * the deterministic `assessDealWatchTarget` gate ever got a chance to run
 * on them at all — i.e. real deal hubs were silently dropped by the AI
 * threshold alone, upstream of the safety gate this threshold exists
 * alongside. Safety is unchanged: confidence >= 70 is still only ONE of two
 * AND-ed conditions (see run-retailer-scout.ts) — DeepSeek confidence alone
 * can never register a page.
 */
export function getAiScoutMinConfidence(
  env: { AI_SCOUT_MIN_CONFIDENCE?: string; [key: string]: string | undefined } = process.env
): number {
  const raw = env.AI_SCOUT_MIN_CONFIDENCE;
  const parsed = raw ? Number(raw) : NaN;

  return Number.isFinite(parsed) && parsed >= 0 && parsed <= 100 ? parsed : 70;
}

export const DEEPSEEK_SCOUT_TIMEOUT_MS = 20_000;
export const DEEPSEEK_SCOUT_MAX_OUTPUT_TOKENS = 2_500;
