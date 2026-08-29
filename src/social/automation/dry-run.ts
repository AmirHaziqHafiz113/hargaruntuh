/**
 * Read-only dry-run analyzer: "if automatic social generation were enabled,
 * which CURRENT active deals would qualify?" (task section 10). Answers
 * that question against real `deals` data WITHOUT ever writing anything —
 * no insert, no update, not even a call to createSocialCandidatesForDeal.
 * Safe to run at any time, feature flag on or off, to validate the policy
 * before ever flipping isAutomaticSocialGenerationEnabled() on.
 *
 * Server-only (reads supabaseAdmin directly — `deals` has a public RLS
 * policy, but it only exposes currently-active rows and never
 * management_source, which this analysis needs to report WHY a manually
 * managed deal is excluded). Every caller must already be behind
 * requireAdmin() (src/lib/auth/admin.ts) if exposed through an admin
 * surface — this module does not check authorization itself, matching
 * every other server-only engine in this codebase.
 */

import "server-only";

import { supabaseAdmin } from "@/lib/supabase-admin";
import type { DealStatus, ManagementSource } from "@/deals/types";

import { AUTO_SOCIAL_POLICY_CONFIG, type AutoSocialPolicyConfig } from "./config";
import { defaultAutoSocialPolicy, type AutoSocialPolicy } from "./policy";

export interface DryRunDealRow {
  dealId: string;
  productName: string;
  productSlug: string | null;
  score: number;
  discountPercent: number | null;
  savingsAmount: number | null;
  managementSource: ManagementSource;
  eligible: boolean;
  reason?: string;
}

export type AutoSocialDryRunResult = { status: "ok"; deals: DryRunDealRow[] } | { status: "error" };

interface RawActiveDealRow {
  id: string;
  status: DealStatus;
  score: number | string;
  discount_percent: number | string | null;
  savings_amount: number | string | null;
  management_source: ManagementSource;
  listing: {
    product: { name: string; slug: string | null } | null;
  } | null;
}

function toNumber(value: unknown): number {
  return Number(value);
}

function toNullableNumber(value: unknown): number | null {
  if (value === null || value === undefined) {
    return null;
  }

  const parsed = Number(value);

  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Every currently `active` deal, regardless of management_source — unlike
 * the automatic pipeline itself (which only ever SEES automated deals, see
 * src/deals/evaluate.ts), this analysis deliberately includes manual ones
 * too, so an admin can see exactly which deals the policy would exclude
 * and why (a manual deal reports `eligible: false, reason: "...manually
 * managed..."`, never silently omitted).
 */
export async function analyzeAutoSocialDryRun(
  policy: AutoSocialPolicy = defaultAutoSocialPolicy,
  config: AutoSocialPolicyConfig = AUTO_SOCIAL_POLICY_CONFIG
): Promise<AutoSocialDryRunResult> {
  try {
    const { data, error } = await supabaseAdmin
      .from("deals")
      .select(
        `
          id,
          status,
          score,
          discount_percent,
          savings_amount,
          management_source,
          listing:listings!inner (
            product:products!inner ( name, slug )
          )
        `
      )
      .eq("status", "active");

    if (error) {
      console.error("[social-automation] dry-run query failed:", error.message);

      return { status: "error" };
    }

    const rows = (data ?? []) as unknown as RawActiveDealRow[];

    const deals: DryRunDealRow[] = rows.map((row) => {
      const score = toNumber(row.score);
      const discountPercent = toNullableNumber(row.discount_percent);
      const savingsAmount = toNullableNumber(row.savings_amount);

      const verdict = policy(
        {
          status: row.status,
          managementSource: row.management_source,
          score,
          discountPercent,
          savingsAmount,
        },
        config
      );

      return {
        dealId: row.id,
        productName: row.listing?.product?.name ?? "Unknown product",
        productSlug: row.listing?.product?.slug ?? null,
        score,
        discountPercent,
        savingsAmount,
        managementSource: row.management_source,
        eligible: verdict.eligible,
        reason: verdict.reason,
      };
    });

    return { status: "ok", deals };
  } catch (error) {
    console.error("[social-automation] dry-run query threw:", error);

    return { status: "error" };
  }
}
