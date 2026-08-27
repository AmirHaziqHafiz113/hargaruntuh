"use server";

/**
 * Admin deal moderation actions for /admin/deals.
 *
 * Each action independently calls requireAdmin() — the (protected) route
 * group's layout already gates the PAGE, but a Server Action is its own
 * entry point and must never rely solely on the page that happened to
 * render its trigger button.
 *
 * These deliberately do NOT call into src/deals/repository.ts's
 * expireDeal()/upsertQualifyingDeal(): those functions carry guards built
 * for the AUTOMATED evaluator (e.g. expireDeal() REFUSES to touch a manual
 * deal), which is the opposite of what a human moderation action needs to
 * do. Every write here goes through `supabaseAdmin` directly, constrained
 * by an explicit whitelist of columns per action — never a generic
 * "update this deal with whatever the form sent" path.
 */

import { revalidatePath } from "next/cache";

import { requireAdmin } from "@/lib/auth/admin";
import { supabaseAdmin } from "@/lib/supabase-admin";

import { type DealModerationContext, loadDealForModeration } from "./queries";
import type { AdminDealAction, DealActionState } from "./types";
import { isDealActionAllowed, isValidUuid, listingPriceStillMatchesDeal } from "./validation";

const NOT_FOUND: DealActionState = { status: "error", message: "Deal tidak dijumpai." };
const NOT_ALLOWED: DealActionState = {
  status: "error",
  message: "Tindakan tidak dibenarkan untuk status semasa.",
};
const CONFLICT: DealActionState = {
  status: "error",
  message: "Deal telah berubah sejak halaman dimuatkan. Sila muat semula.",
};
const SAVE_FAILED: DealActionState = { status: "error", message: "Perubahan gagal disimpan." };
const PRICE_CHANGED: DealActionState = {
  status: "error",
  message: "Harga listing telah berubah. Jalankan penilaian deal semula.",
};
const OK: DealActionState = { status: "ok" };

type Loaded =
  | { ok: true; context: DealModerationContext }
  | { ok: false; state: DealActionState };

/**
 * Shared prelude for every action: authorize, validate the id shape (never
 * pass unvalidated input to a query), and fetch FRESH state — this is what
 * makes the action's subsequent transition check current, not based on
 * whatever the page rendered when it was loaded.
 */
async function loadAndAuthorize(dealId: string): Promise<Loaded> {
  await requireAdmin();

  if (!isValidUuid(dealId)) {
    return { ok: false, state: NOT_FOUND };
  }

  const context = await loadDealForModeration(dealId);

  if (!context) {
    return { ok: false, state: NOT_FOUND };
  }

  return { ok: true, context };
}

function checkAllowed(context: DealModerationContext, action: AdminDealAction): DealActionState | null {
  if (!isDealActionAllowed(context.status, context.managementSource, action)) {
    return NOT_ALLOWED;
  }

  return null;
}

/**
 * Revalidates every public surface a deal's visibility can affect. Scoped to
 * the SPECIFIC product/category/marketplace this deal belongs to, plus the
 * always-relevant aggregate pages — never an enumeration of every product or
 * category URL.
 */
function revalidateDealSurfaces(context: DealModerationContext): void {
  revalidatePath("/admin/deals");
  revalidatePath("/");
  revalidatePath("/deals");
  revalidatePath("/products");
  revalidatePath(`/marketplace/${context.marketplaceSlug}`);

  if (context.categorySlug) {
    revalidatePath(`/category/${context.categorySlug}`);
  }

  if (context.productSlug) {
    revalidatePath(`/products/${context.productSlug}`);
  }
}

/**
 * Applies a whitelisted update, guarded by a conditional `.eq("status", ...)`
 * (and, when given, `.eq("management_source", ...)`) so a deal that changed
 * between the fetch above and this write is never blindly overwritten — see
 * the task's concurrency requirement. `.select("id")` is what lets us tell
 * "the guard matched zero rows" (a real conflict) apart from "the update
 * itself failed" (a genuine error).
 */
async function applyModeration(
  context: DealModerationContext,
  update: Record<string, unknown>,
  options?: { requireManagementSource?: "manual" }
): Promise<DealActionState> {
  let query = supabaseAdmin
    .from("deals")
    .update(update)
    .eq("id", context.dealId)
    .eq("status", context.status);

  if (options?.requireManagementSource) {
    query = query.eq("management_source", options.requireManagementSource);
  }

  const { data, error } = await query.select("id");

  if (error) {
    console.error("[admin-deals] moderation update failed:", error.message);

    return SAVE_FAILED;
  }

  if (!data || data.length === 0) {
    return CONFLICT;
  }

  revalidateDealSurfaces(context);

  return OK;
}

/** status = 'hidden', management_source = 'manual'. No longer publicly visible; the row itself is preserved. */
export async function hideDeal(
  dealId: string,
  _prevState: DealActionState,
  _formData: FormData
): Promise<DealActionState> {
  const loaded = await loadAndAuthorize(dealId);

  if (!loaded.ok) {
    return loaded.state;
  }

  const disallowed = checkAllowed(loaded.context, "hide");

  if (disallowed) {
    return disallowed;
  }

  return applyModeration(loaded.context, {
    status: "hidden",
    management_source: "manual",
    updated_at: new Date().toISOString(),
  });
}

/** status = 'rejected', management_source = 'manual'. An explicit "this should not appear" moderation decision; the row is preserved. */
export async function rejectDeal(
  dealId: string,
  _prevState: DealActionState,
  _formData: FormData
): Promise<DealActionState> {
  const loaded = await loadAndAuthorize(dealId);

  if (!loaded.ok) {
    return loaded.state;
  }

  const disallowed = checkAllowed(loaded.context, "reject");

  if (disallowed) {
    return disallowed;
  }

  return applyModeration(loaded.context, {
    status: "rejected",
    management_source: "manual",
    updated_at: new Date().toISOString(),
  });
}

/**
 * status = 'expired', management_source = 'manual'.
 *
 * `expires_at` must satisfy `deals_expires_after_starts` (expires_at IS NULL
 * OR expires_at >= starts_at — relaxed to `>=` by migration
 * 0004_deal_management.sql specifically so a deal can expire at the instant
 * it started). Mirrors that exact rule: `now()` normally, or `starts_at`
 * itself in the (edge-case) scenario where `starts_at` is somehow still in
 * the future.
 */
export async function expireDeal(
  dealId: string,
  _prevState: DealActionState,
  _formData: FormData
): Promise<DealActionState> {
  const loaded = await loadAndAuthorize(dealId);

  if (!loaded.ok) {
    return loaded.state;
  }

  const { context } = loaded;
  const disallowed = checkAllowed(context, "expire");

  if (disallowed) {
    return disallowed;
  }

  const now = new Date();
  const startsAt = new Date(context.startsAt);
  const expiresAt = startsAt.getTime() > now.getTime() ? context.startsAt : now.toISOString();

  return applyModeration(context, {
    status: "expired",
    management_source: "manual",
    expires_at: expiresAt,
    updated_at: now.toISOString(),
  });
}

/**
 * status = 'active', management_source = 'manual' — but ONLY when the
 * listing's live current price still exactly equals the deal's own recorded
 * `current_price`. If the price has moved since this deal was last
 * evaluated, the stored reference price/savings/discount/score can no
 * longer be trusted as truthful, so this refuses rather than publishing a
 * stale deal — see PRICE_CHANGED. Never recalculates score/discount/savings
 * itself; those are only ever written by the real evaluator
 * (src/deals/score.ts).
 *
 * Timing: `starts_at` is preserved unless it is somehow still in the future
 * (clamped to now in that edge case), and `expires_at` is cleared — the
 * exact same "qualifying again, so not expired" convention
 * upsertQualifyingDeal() itself uses (src/deals/repository.ts).
 */
export async function activateDeal(
  dealId: string,
  _prevState: DealActionState,
  _formData: FormData
): Promise<DealActionState> {
  const loaded = await loadAndAuthorize(dealId);

  if (!loaded.ok) {
    return loaded.state;
  }

  const { context } = loaded;
  const disallowed = checkAllowed(context, "activate");

  if (disallowed) {
    return disallowed;
  }

  if (!listingPriceStillMatchesDeal(context.currentPrice, context.listingCurrentPrice)) {
    return PRICE_CHANGED;
  }

  const now = new Date();
  const startsAt =
    new Date(context.startsAt).getTime() > now.getTime() ? now.toISOString() : context.startsAt;

  return applyModeration(context, {
    status: "active",
    management_source: "manual",
    starts_at: startsAt,
    expires_at: null,
    updated_at: now.toISOString(),
  });
}

/**
 * Releases a manual lock back to the automated evaluator: management_source
 * = 'automated', status = 'candidate', expires_at cleared.
 *
 * WHY 'candidate' specifically — findExistingDeal() (src/deals/repository.ts)
 * only ever looks up a listing's deal via
 * `.in("status", ["active", "candidate"])`. A row left at 'hidden',
 * 'rejected', or 'expired' — even with management_source flipped to
 * 'automated' — is therefore INVISIBLE to that lookup on the next
 * evaluation pass: the evaluator would treat the listing as having no
 * existing deal at all, at best inserting an orphaned duplicate row rather
 * than ever revisiting this one. 'candidate' is the one status the evaluator
 * actually re-examines, so it is the only choice that genuinely returns
 * control rather than merely relabeling a row the evaluator will never look
 * at again.
 *
 * 'candidate' (not 'active') also guarantees this never re-appears publicly
 * "for free": the public RLS policy on `deals` only ever exposes
 * `status = 'active'` rows, so returning control here cannot itself grant
 * public visibility — only the NEXT real evaluation pass can, by
 * independently re-assessing the listing's actual price history and
 * deciding active/candidate/expired on its own merits.
 */
export async function returnDealToAutomation(
  dealId: string,
  _prevState: DealActionState,
  _formData: FormData
): Promise<DealActionState> {
  const loaded = await loadAndAuthorize(dealId);

  if (!loaded.ok) {
    return loaded.state;
  }

  const { context } = loaded;
  const disallowed = checkAllowed(context, "return-to-automation");

  if (disallowed) {
    return disallowed;
  }

  return applyModeration(
    context,
    {
      status: "candidate",
      management_source: "automated",
      expires_at: null,
      updated_at: new Date().toISOString(),
    },
    { requireManagementSource: "manual" }
  );
}
