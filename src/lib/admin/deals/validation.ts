/**
 * Pure validation and state-machine logic for admin deal moderation. No
 * database, no clock — src/lib/admin/deals/queries.ts and actions.ts hold
 * the Supabase-touching counterparts.
 */

import type { DealStatus, ManagementSource } from "@/deals/types";

import type { AdminDealAction } from "./types";

const MAX_QUERY_LENGTH = 100;

/** Trims, collapses repeated whitespace, caps length. Mirrors src/lib/products/search-query.ts's normalizeSearchQuery. */
export function normalizeAdminDealQuery(raw: string): string {
  return raw.trim().replace(/\s+/g, " ").slice(0, MAX_QUERY_LENGTH);
}

export function splitAdminDealQueryWords(normalizedQuery: string): string[] {
  return normalizedQuery.length === 0 ? [] : normalizedQuery.split(" ");
}

/**
 * Escapes a word for safe use inside a `%...%` ILIKE pattern passed through
 * the Supabase query BUILDER (`.ilike(column, pattern)`), never a hand-built
 * PostgREST filter string — same reasoning as
 * src/lib/products/search-query.ts's escapeLikePattern.
 */
export function escapeLikePattern(word: string): string {
  return word.replace(/\\/g, "\\\\").replace(/%/g, "\\%").replace(/_/g, "\\_");
}

export function buildContainsPattern(word: string): string {
  return `%${escapeLikePattern(word)}%`;
}

/** Clamps to 0–100 inclusive. Non-finite input (NaN, Infinity) becomes undefined — the filter simply doesn't apply rather than producing a broken query. */
export function clampMinScore(raw: number): number | undefined {
  if (!Number.isFinite(raw)) {
    return undefined;
  }

  return Math.min(Math.max(raw, 0), 100);
}

const UUID_PATTERN =
  /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

export function isValidUuid(value: string): boolean {
  return UUID_PATTERN.test(value);
}

/**
 * Which moderation actions make sense for a deal currently in this exact
 * (status, managementSource) state — the single source of truth for BOTH
 * which buttons the table renders AND what each server action re-checks
 * against freshly-fetched state before mutating (src/lib/admin/deals/actions.ts).
 *
 * Rules, derived from the deal lifecycle (src/deals/evaluate.ts,
 * repository.ts) and this feature's own moderation semantics:
 *   - "active": Hide always available; Reject only when still automated
 *     (an admin who already manually activated a deal wouldn't "reject" it —
 *     Hide/Expire/Return-to-Automation are the coherent next steps); Expire
 *     always available.
 *   - "candidate": Activate, Reject, Hide.
 *   - "hidden" / "rejected" / "expired": Activate only (subject to the
 *     price-match safety check in actions.ts) — hiding/rejecting/expiring an
 *     already-terminal row is meaningless.
 *   - Whenever `managementSource === "manual"`, Return to Automation is also
 *     available, regardless of status — it is the one way to release a
 *     manual lock.
 */
export function getAvailableDealActions(
  status: DealStatus,
  managementSource: ManagementSource
): AdminDealAction[] {
  const actions: AdminDealAction[] = [];

  switch (status) {
    case "active":
      actions.push("hide");
      if (managementSource === "automated") {
        actions.push("reject");
      }
      actions.push("expire");
      break;
    case "candidate":
      actions.push("activate", "reject", "hide");
      break;
    case "hidden":
    case "rejected":
    case "expired":
      actions.push("activate");
      break;
  }

  if (managementSource === "manual") {
    actions.push("return-to-automation");
  }

  return actions;
}

export function isDealActionAllowed(
  status: DealStatus,
  managementSource: ManagementSource,
  action: AdminDealAction
): boolean {
  return getAvailableDealActions(status, managementSource).includes(action);
}

/**
 * At minimum, the listing's CURRENT price must still exactly equal the
 * deal's stored `current_price` — the task's own conservative activation
 * safety rule. Exact equality, not a tolerance band: any drift means the
 * recorded deal figures (reference price, savings, discount, score) can no
 * longer be trusted as truthful without a fresh evaluation.
 */
export function listingPriceStillMatchesDeal(
  dealCurrentPrice: number,
  listingCurrentPrice: number
): boolean {
  return dealCurrentPrice === listingCurrentPrice;
}

/**
 * Whether the "Verify Deal" action (src/deals/verify-website-candidate.ts)
 * should even be OFFERED for a row — presentation only, mirroring
 * isDealActionAllowed's own split: the server action re-checks every
 * eligibility rule itself against fresh state regardless of what this
 * says. Only a `candidate` deal on a `web-crawl`-sourced listing is ever
 * offered verification — every other status/source combination (active,
 * expired, rejected, hidden, or a trusted marketplace candidate) never
 * shows the button at all.
 */
export function canVerifyWebsiteDealCandidate(status: DealStatus, isWebsiteSource: boolean): boolean {
  return isWebsiteSource && status === "candidate";
}
