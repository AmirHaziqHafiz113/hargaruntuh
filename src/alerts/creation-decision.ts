/**
 * Pure idempotency decision logic for createOrRenewPriceAlert
 * (src/alerts/service.ts) — the "duplicate request/idempotency" behavior
 * this task asks for. No database — service.ts fetches (at most) one
 * existing row for the exact (email, product, listing, trigger_mode) key
 * and hands its status here to decide what to do. Split out specifically so
 * this decision is unit-testable without touching supabaseAdmin, the same
 * "extract the pure decision out of the DB-touching module" pattern already
 * used by src/social/candidate-decision.ts.
 */

import type { PriceAlertStatus } from "./types";

export type AlertCreationDecision =
  | { mode: "insert" }
  | { mode: "renew" }
  | { mode: "reuse-active" };

/**
 * `existingStatus` is null when no row exists yet for this exact key.
 *   - null, or an already-`unsubscribed` row: INSERT/reset to a fresh
 *     pending_confirmation cycle (a deliberate resubscribe is allowed).
 *   - a `pending_confirmation` row: RENEW — resend confirmation with a
 *     fresh token, never a second row.
 *   - `active`/`paused`/`triggered`: REUSE-ACTIVE — a working subscription
 *     already covers this request; do not touch it, do not send another
 *     email, but still report the same generic success to the caller.
 */
export function decideAlertCreationAction(existingStatus: PriceAlertStatus | null): AlertCreationDecision {
  if (existingStatus === null) {
    return { mode: "insert" };
  }

  if (existingStatus === "pending_confirmation" || existingStatus === "unsubscribed") {
    return { mode: "renew" };
  }

  return { mode: "reuse-active" };
}
