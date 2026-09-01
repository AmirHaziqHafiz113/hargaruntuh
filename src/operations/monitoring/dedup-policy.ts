/**
 * Noise-control policy for recordOperationalEvent() — pure decision logic,
 * no database. record-event.ts is what actually queries for an existing
 * match and calls shouldSkipRecording() with the result.
 *
 * Three strategies cover every event type this task defines:
 *
 *  - "always": every occurrence is its own distinct, meaningful event
 *    (source_recovered — each recovery is a real, separate action; the
 *    future social_publish_failed/notification_delivery_failed, one per
 *    attempt).
 *  - "once_per_run": at most one event of this type per import_run_id,
 *    regardless of how many times the surrounding code might otherwise
 *    re-report it — a run only fails/gets stuck/fails deal-evaluation
 *    once, ever, since a run's id never changes and a retry creates a
 *    genuinely NEW run.
 *  - "cooldown": at most one event of this type (optionally scoped to one
 *    source) within a rolling time window — for a condition that could
 *    otherwise repeat every single tick (source_not_configured: the same
 *    misconfiguration is true on every 5-minute check until fixed;
 *    scheduler_tick_failed: a sustained outage would otherwise fail every
 *    tick). This is the literal "repeated scheduler failure may update
 *    health state instead of inserting endlessly" / "source-not-configured
 *    should not create a new warning every 5 minutes" policy the task asks
 *    for.
 */

import type { OperationalEventType } from "./types";

export type DedupStrategy =
  | { kind: "always" }
  | { kind: "once_per_run" }
  | { kind: "cooldown"; scope: "source" | "global"; cooldownMs: number };

const THIRTY_MINUTES_MS = 30 * 60 * 1000;
const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000;

export function dedupStrategyFor(eventType: OperationalEventType): DedupStrategy {
  switch (eventType) {
    case "source_import_failed":
    case "source_import_stuck":
    case "deal_evaluation_failed":
      return { kind: "once_per_run" };
    case "source_not_configured":
      return { kind: "cooldown", scope: "source", cooldownMs: TWENTY_FOUR_HOURS_MS };
    case "retailer_discovery_failed":
      // Discovery is manually triggered (no scheduler involvement yet — see
      // src/operations/retailers/discovery-runner.ts), so there is no
      // per-run id to key an "once_per_run" strategy on the way
      // source_import_failed does. A 30-minute per-source cooldown stops an
      // admin repeatedly clicking "Discover Site" against a genuinely
      // broken retailer from producing a new event on every click, while
      // still surfacing the problem again if it's still happening later.
      return { kind: "cooldown", scope: "source", cooldownMs: THIRTY_MINUTES_MS };
    case "scheduler_tick_failed":
      // Ticks fire every 5 minutes (wrangler.jsonc); a 30-minute cooldown
      // means a sustained outage produces roughly one event every 6 ticks
      // instead of one per tick, while still refreshing periodically
      // rather than going silent for the rest of the outage.
      return { kind: "cooldown", scope: "global", cooldownMs: THIRTY_MINUTES_MS };
    case "social_candidate_generation_failed":
      // Global, not per-deal — operational_events has no deal_id column
      // (the affected deal is recorded in metadata instead, see
      // src/social/automation/queue-service.ts), so "source" scope isn't
      // available here. A 30-minute cooldown, same reasoning as
      // scheduler_tick_failed: deal evaluation also runs every 5 minutes,
      // so a sustained generation failure still surfaces periodically
      // rather than flooding the log once per tick.
      return { kind: "cooldown", scope: "global", cooldownMs: THIRTY_MINUTES_MS };
    case "source_recovered":
    case "social_publish_failed":
    case "notification_delivery_failed":
    case "social_publishing_recovered":
    default:
      return { kind: "always" };
  }
}

/**
 * The actual yes/no decision, given whether record-event.ts's existence
 * check already found a matching prior event. Trivial on its own — kept as
 * a separate named function so the DECISION is unit-testable independent
 * of any Supabase query, matching this codebase's established "pure
 * policy, tested; DB-querying wrapper, not unit-tested" split (see
 * src/operations/imports/stale.ts / overlap.ts for the same convention).
 */
export function shouldSkipRecording(strategy: DedupStrategy, existingMatchFound: boolean): boolean {
  if (strategy.kind === "always") {
    return false;
  }

  return existingMatchFound;
}
