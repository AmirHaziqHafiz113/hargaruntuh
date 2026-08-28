/**
 * Pure decision logic for the confirmation/unsubscribe token flows
 * (src/alerts/service.ts). No database — split out specifically so the
 * security properties this hardening pass requires (expired tokens cannot
 * confirm, a second confirmation cannot perform another state change, a
 * malformed/mismatched token is always rejected) are directly unit
 * testable, the same "extract the pure decision out of the DB-touching
 * module" pattern already used by src/social/candidate-decision.ts and
 * src/alerts/creation-decision.ts.
 */

import { isConfirmationExpired } from "./confirmation";
import { isConfirmable, isUnsubscribable } from "./lifecycle";
import { timingSafeEqualHex } from "./tokens";
import type { PriceAlertStatus } from "./types";

export interface ConfirmableRowInput {
  status: PriceAlertStatus;
  /** Null once already consumed by a prior successful confirmation (see 0014_price_alerts.sql) — a null here always means "not confirmable", regardless of what hash was supplied. */
  storedTokenHash: string | null;
  suppliedTokenHash: string;
  expiresAt: string | null;
}

/**
 * True only when EVERY one of these holds: a token hash is actually stored
 * (not already consumed), it matches what was supplied (constant-time), the
 * alert is currently in a confirmable status (pending_confirmation only —
 * see src/alerts/lifecycle.ts), and the confirmation window has not
 * expired. This is the ENTIRE confirmation decision — both
 * checkConfirmationToken (GET, read-only) and confirmPriceAlert (POST,
 * mutating) in src/alerts/service.ts call this same predicate, so a repeat
 * POST after a successful confirmation (storedTokenHash now null) and an
 * expired token both fail this the exact same way a token that never
 * existed does.
 */
export function isTokenConfirmable(input: ConfirmableRowInput, now: Date): boolean {
  return (
    input.storedTokenHash !== null &&
    timingSafeEqualHex(input.storedTokenHash, input.suppliedTokenHash) &&
    isConfirmable(input.status) &&
    !isConfirmationExpired(input.expiresAt, now)
  );
}

/** The unsubscribe-token half of the same principle: a null or mismatched stored hash is always rejected, constant-time compared. */
export function isUnsubscribeTokenValid(storedTokenHash: string | null, suppliedTokenHash: string): boolean {
  return storedTokenHash !== null && timingSafeEqualHex(storedTokenHash, suppliedTokenHash);
}

/** Whether an already-token-verified alert should actually be transitioned to unsubscribed, or treated as an idempotent no-op success — see src/alerts/lifecycle.ts's isUnsubscribable for the full status table. */
export function shouldTransitionToUnsubscribed(status: PriceAlertStatus): boolean {
  return isUnsubscribable(status);
}
