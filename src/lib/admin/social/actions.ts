"use server";

/**
 * Admin social-post server actions for /admin/social and /admin/deals.
 *
 * Each action independently calls requireAdmin() — the (protected) route
 * group's layout already gates the PAGE, but a Server Action is its own
 * entry point and must never rely solely on the page that happened to
 * render its trigger button. Same prelude shape as
 * src/lib/admin/deals/actions.ts: authorize, validate the id shape, fetch
 * FRESH state, validate the transition against that fresh state (never a
 * hidden form field), apply a whitelisted, conditionally-guarded update.
 *
 * NO action here ever calls a SocialPublisher or makes a network request —
 * every one of them only ever writes `social_posts` columns.
 */

import { revalidatePath } from "next/cache";

import { requireAdmin } from "@/lib/auth/admin";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { isSocialActionAllowed, nextStatusForAction, type SocialAdminAction } from "@/social/lifecycle";
import { parseScheduleInput } from "@/social/scheduling";
import { createSocialCandidatesForDeal } from "@/social/service";
import { isSocialPlatform } from "@/social/types";
import { isValidUuid, validateCaptionEdit } from "@/social/validation";

import { loadSocialPostForModeration, type SocialPostModerationContext } from "./queries";
import type { SocialActionState } from "./types";

const NOT_FOUND: SocialActionState = { status: "error", message: "Social post tidak dijumpai." };
const NOT_ALLOWED: SocialActionState = { status: "error", message: "Tindakan tidak dibenarkan untuk status semasa." };
const CONFLICT: SocialActionState = {
  status: "error",
  message: "Rekod telah berubah sejak halaman dimuatkan. Sila muat semula.",
};
const SAVE_FAILED: SocialActionState = { status: "error", message: "Perubahan gagal disimpan." };
const OK: SocialActionState = { status: "ok" };

type Loaded = { ok: true; context: SocialPostModerationContext } | { ok: false; state: SocialActionState };

async function loadAndAuthorize(id: string): Promise<Loaded> {
  await requireAdmin();

  if (!isValidUuid(id)) {
    return { ok: false, state: NOT_FOUND };
  }

  const context = await loadSocialPostForModeration(id);

  if (!context) {
    return { ok: false, state: NOT_FOUND };
  }

  return { ok: true, context };
}

function checkAllowed(context: SocialPostModerationContext, action: SocialAdminAction): SocialActionState | null {
  if (!isSocialActionAllowed(context.status, action)) {
    return NOT_ALLOWED;
  }

  return null;
}

function revalidateSocialSurfaces(): void {
  revalidatePath("/admin/social");
  revalidatePath("/admin/deals");
}

/**
 * Applies a whitelisted update, guarded by a conditional `.eq("status", ...)`
 * so a post that changed between the fetch above and this write is never
 * blindly overwritten — same concurrency guard as
 * src/lib/admin/deals/actions.ts's applyModeration. `.select("id")` is what
 * distinguishes "the guard matched zero rows" (a real conflict) from
 * "nothing went wrong, but there was nothing to update".
 */
async function applyUpdate(context: SocialPostModerationContext, update: Record<string, unknown>): Promise<SocialActionState> {
  const { data, error } = await supabaseAdmin
    .from("social_posts")
    .update(update)
    .eq("id", context.id)
    .eq("status", context.status)
    .select("id");

  if (error) {
    console.error("[admin-social] update failed:", error.message);

    return SAVE_FAILED;
  }

  if (!data || data.length === 0) {
    return CONFLICT;
  }

  revalidateSocialSurfaces();

  return OK;
}

/** A plain status-transition action with no extra input — every simple button (approve, reject, submit-for-review, return-to-draft, return-to-review, cancel-schedule, cancel, retry) shares this shape. */
function makeTransitionAction(action: SocialAdminAction) {
  return async function transitionAction(
    id: string,
    _prevState: SocialActionState,
    _formData: FormData
  ): Promise<SocialActionState> {
    const loaded = await loadAndAuthorize(id);

    if (!loaded.ok) {
      return loaded.state;
    }

    const disallowed = checkAllowed(loaded.context, action);

    if (disallowed) {
      return disallowed;
    }

    return applyUpdate(loaded.context, {
      status: nextStatusForAction(action),
      updated_at: new Date().toISOString(),
    });
  };
}

export const submitSocialPostForReview = makeTransitionAction("submit-for-review");
export const returnSocialPostToDraft = makeTransitionAction("return-to-draft");
export const approveSocialPost = makeTransitionAction("approve");
export const rejectSocialPost = makeTransitionAction("reject");
export const returnSocialPostToReview = makeTransitionAction("return-to-review");
export const cancelSocialPostSchedule = makeTransitionAction("cancel-schedule");
export const cancelSocialPost = makeTransitionAction("cancel");

/**
 * Manual retry for a FAILED publish attempt (task section 15 —
 * distinct from src/social/lifecycle.ts's generic `TRANSITIONS.retry.to`
 * fallback; see that module's own doc for why). Deliberately not
 * makeTransitionAction: the target status depends on the post's own
 * state, and the retryable fields a failed publish attempt left behind
 * must be cleared, not just the status.
 *
 * - requireAdmin() + isValidUuid + fresh read: loadAndAuthorize, same as
 *   every other action here.
 * - Only valid from `failed` (isSocialActionAllowed/getAvailableSocialActions
 *   still gate this — never published/cancelled/rejected/anything else).
 * - Returns to `scheduled` (if the post still has a scheduled_at — the
 *   admin's original schedule choice) or `approved` (if it never had
 *   one, or is being retried from a state that predates scheduling) —
 *   never `draft`: the CAPTION was never the problem, only the publish
 *   attempt was, so no re-review is forced.
 * - Clears publish_error_code/last_error/publish_next_attempt_at and
 *   resets attempt_count to 0 — a deliberate human intervention gets a
 *   full fresh automated-retry budget (src/social/publishing/retry-policy.ts),
 *   not the remainder of the one the failed attempts already used up.
 * - The conditional `.eq("status", "failed")` guard inside applyUpdate
 *   still applies (same concurrency guard every other action here uses),
 *   so this can never fire against a row that moved on since the read.
 */
export async function retrySocialPost(
  id: string,
  _prevState: SocialActionState,
  _formData: FormData
): Promise<SocialActionState> {
  const loaded = await loadAndAuthorize(id);

  if (!loaded.ok) {
    return loaded.state;
  }

  const disallowed = checkAllowed(loaded.context, "retry");

  if (disallowed) {
    return disallowed;
  }

  const targetStatus = loaded.context.scheduledAt !== null ? "scheduled" : "approved";

  return applyUpdate(loaded.context, {
    status: targetStatus,
    publish_error_code: null,
    last_error: null,
    publish_next_attempt_at: null,
    attempt_count: 0,
    updated_at: new Date().toISOString(),
  });
}

/**
 * Schedules (or reschedules) an approved/already-scheduled post. Requires
 * `formData.get("scheduledAt")` — an `<input type="datetime-local">` value,
 * interpreted as Asia/Kuala_Lumpur wall-clock time (src/social/scheduling.ts).
 * Rejects a past time and rejects scheduling anything not currently
 * `approved` or `scheduled` (see SOCIAL_ADMIN_ACTIONS' "schedule" transition).
 */
export async function scheduleSocialPost(
  id: string,
  _prevState: SocialActionState,
  formData: FormData
): Promise<SocialActionState> {
  const loaded = await loadAndAuthorize(id);

  if (!loaded.ok) {
    return loaded.state;
  }

  const disallowed = checkAllowed(loaded.context, "schedule");

  if (disallowed) {
    return disallowed;
  }

  const raw = formData.get("scheduledAt");
  const parsed = parseScheduleInput(typeof raw === "string" ? raw : "");

  if (!parsed.ok) {
    return { status: "error", message: parsed.reason };
  }

  return applyUpdate(loaded.context, {
    status: "scheduled",
    scheduled_at: parsed.iso,
    updated_at: new Date().toISOString(),
  });
}

/**
 * Saves an edited caption. Requires `formData.get("caption")`. Only legal
 * while the post is draft/pending_review (src/social/lifecycle.ts's
 * isCaptionEditable) — approving locks the caption; an admin must explicitly
 * return-to-review first to edit it again.
 */
export async function updateSocialPostCaption(
  id: string,
  _prevState: SocialActionState,
  formData: FormData
): Promise<SocialActionState> {
  const loaded = await loadAndAuthorize(id);

  if (!loaded.ok) {
    return loaded.state;
  }

  if (loaded.context.status !== "draft" && loaded.context.status !== "pending_review") {
    return NOT_ALLOWED;
  }

  const raw = formData.get("caption");
  const validated = validateCaptionEdit(typeof raw === "string" ? raw : "");

  if (!validated.ok) {
    return { status: "error", message: validated.reason };
  }

  const { data, error } = await supabaseAdmin
    .from("social_posts")
    .update({ caption: validated.caption, updated_at: new Date().toISOString() })
    .eq("id", loaded.context.id)
    .eq("status", loaded.context.status)
    .select("id");

  if (error) {
    console.error("[admin-social] caption update failed:", error.message);

    return SAVE_FAILED;
  }

  if (!data || data.length === 0) {
    return CONFLICT;
  }

  revalidateSocialSurfaces();

  return OK;
}

/**
 * "Generate Social Post from a deal" — the one creation action, used from
 * both /admin/deals and /admin/social. `dealId` is bound server-side by the
 * caller (DealActionButton-style `.bind(null, dealId)`), never trusted from
 * a hidden form field; `formData.get("platform")` supplies the one thing the
 * admin actually chooses.
 */
export async function generateSocialPostForDeal(
  dealId: string,
  _prevState: SocialActionState,
  formData: FormData
): Promise<SocialActionState> {
  await requireAdmin();

  if (!isValidUuid(dealId)) {
    return NOT_FOUND;
  }

  const rawPlatform = formData.get("platform");
  const platform = typeof rawPlatform === "string" ? rawPlatform : "";

  if (!isSocialPlatform(platform)) {
    return { status: "error", message: "Platform tidak sah." };
  }

  const result = await createSocialCandidatesForDeal(dealId, { platforms: [platform] });

  switch (result.status) {
    case "ok":
      revalidateSocialSurfaces();

      return OK;
    case "not_found":
      return NOT_FOUND;
    case "ineligible":
      return { status: "error", message: result.reason };
    case "error":
      return { status: "error", message: result.message };
  }
}
