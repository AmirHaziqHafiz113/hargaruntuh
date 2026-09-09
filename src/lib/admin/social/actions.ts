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
import { generateUniqueProductSocialQueue } from "@/social/queue-generation";
import { isSocialQueueGenerationCount } from "@/social/queue-generation-config";
import { parseScheduleInput } from "@/social/scheduling";
import { createSocialCandidatesForDeal } from "@/social/service";
import { isSocialPlatform } from "@/social/types";
import { isManualPostPlatform, isValidUuid, validateCaptionEdit, validateManualPostText } from "@/social/validation";

import { loadSocialPostForModeration, type SocialPostModerationContext } from "./queries";
import type { GenerateSocialQueueActionState, SocialActionState } from "./types";

const NOT_FOUND: SocialActionState = { status: "error", message: "Social post not found." };
const NOT_ALLOWED: SocialActionState = { status: "error", message: "This action is not allowed for the current status." };
const CONFLICT: SocialActionState = {
  status: "error",
  message: "This record has changed since the page loaded. Please reload.",
};
const SAVE_FAILED: SocialActionState = { status: "error", message: "Changes could not be saved." };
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
    return { status: "error", message: "Invalid platform." };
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

/**
 * "Create Manual Post" — the admin-authored, free-form composer
 * (/admin/social). Unlike generateSocialPostForDeal above, this creates a
 * post with NO deal reference at all (`deal_id: null`, made legal by
 * supabase/migrations/0019_manual_social_posts.sql) and no generated
 * caption — the admin's own typed text, verbatim.
 *
 * TEXT ONLY (no image_url) and X/Threads ONLY
 * (isManualPostPlatform/validateManualPostText, src/social/validation.ts) —
 * this task's own explicit first-version scope; nothing here prevents a
 * later task from widening either.
 *
 * Always inserts `status: "pending_review"`, `generation_source: "manual"`,
 * `content_version: 1` — never publishes, never skips review, exactly like
 * every other social-post creation path in this codebase. The optional
 * `scheduledAt` field (parsed the same way SocialScheduleForm's own input
 * is — src/social/scheduling.ts) is stored on `scheduled_at` immediately IF
 * given, purely so the admin does not have to re-type it later — it has NO
 * effect on `status`, which stays `pending_review` regardless: reaching
 * `scheduled` still requires the normal approve -> schedule transitions
 * (src/social/lifecycle.ts), so a filled-in schedule time can never be used
 * to bypass review.
 *
 * `social_posts_dedupe_idx (deal_id, platform, content_version)` never
 * blocks this: PostgreSQL treats every NULL as distinct from every other
 * NULL for uniqueness, so any number of manual posts for the same platform
 * can coexist.
 */
export async function createManualSocialPostAction(
  _prevState: SocialActionState,
  formData: FormData
): Promise<SocialActionState> {
  await requireAdmin();

  const rawPlatform = formData.get("platform");
  const platform = typeof rawPlatform === "string" ? rawPlatform : "";

  if (!isManualPostPlatform(platform)) {
    return { status: "error", message: "Select a valid platform (X or Threads)." };
  }

  const rawText = formData.get("text");
  const textResult = validateManualPostText(platform, typeof rawText === "string" ? rawText : "");

  if (!textResult.ok) {
    return { status: "error", message: textResult.reason };
  }

  const rawScheduledAt = formData.get("scheduledAt");
  let scheduledIso: string | null = null;

  if (typeof rawScheduledAt === "string" && rawScheduledAt.trim().length > 0) {
    const parsed = parseScheduleInput(rawScheduledAt);

    if (!parsed.ok) {
      return { status: "error", message: parsed.reason };
    }

    scheduledIso = parsed.iso;
  }

  const { error } = await supabaseAdmin.from("social_posts").insert({
    deal_id: null,
    platform,
    status: "pending_review",
    caption: textResult.text,
    destination_url: null,
    image_url: null,
    content_version: 1,
    generation_source: "manual",
    scheduled_at: scheduledIso,
  });

  if (error) {
    console.error("[admin-social] manual post insert failed:", error.message);

    return SAVE_FAILED;
  }

  revalidateSocialSurfaces();

  return OK;
}

/**
 * "Generate Social Posts" (Social Publishing Queue, task section 10) — the
 * one batch-creation action. `formData.get("count")` must be one of
 * SOCIAL_QUEUE_GENERATION_COUNT_OPTIONS (1/5/10); the actual selection/
 * creation work is entirely delegated to
 * generateUniqueProductSocialQueue (src/social/queue-generation.ts), which
 * itself delegates every single candidate's creation to the EXISTING
 * createSocialCandidatesForDeal — this action is a thin, authorized entry
 * point only.
 */
export async function generateSocialQueueAction(
  _prevState: GenerateSocialQueueActionState,
  formData: FormData
): Promise<GenerateSocialQueueActionState> {
  await requireAdmin();

  const rawCount = formData.get("count");
  const count = typeof rawCount === "string" ? Number(rawCount) : NaN;

  if (!Number.isInteger(count) || !isSocialQueueGenerationCount(count)) {
    return { status: "error", message: "Choose how many social posts to generate (1, 5, or 10)." };
  }

  const result = await generateUniqueProductSocialQueue(count);

  if (result.status === "error") {
    return { status: "error", message: result.message };
  }

  revalidateSocialSurfaces();

  return {
    status: "ok",
    createdCount: result.created.length,
    skippedForDuplicateProduct: result.skippedForDuplicateProduct,
    skippedForIneligibleSaleEvent: result.skippedForIneligibleSaleEvent,
    skippedForMissingImage: result.skippedForMissingImage,
    requestedCount: result.requestedCount,
  };
}

/**
 * Campaign-level approve/reject (task 13, section 3: "ONE Approve button —
 * approves ALL eligible platform deliveries in that campaign... No separate
 * X/Threads approval"). Deliberately NOT a new lifecycle — loops over every
 * social_posts row sharing `campaignId` and applies the EXISTING per-row
 * isSocialActionAllowed/nextStatusForAction/applyUpdate machinery to each
 * one individually, exactly as if an admin had clicked each platform's own
 * approve/reject button in turn. A row whose current status does not allow
 * the action (e.g. already published, or already rejected) is simply
 * skipped — one row's ineligible state never blocks another platform's row
 * in the same campaign from being approved/rejected (task section 4: X and
 * Threads remain independent after approval).
 */
async function applyCampaignAction(campaignId: string, resolveAction: (status: string) => SocialAdminAction | null): Promise<SocialActionState> {
  await requireAdmin();

  if (!isValidUuid(campaignId)) {
    return NOT_FOUND;
  }

  const { data, error } = await supabaseAdmin.from("social_posts").select("id, status").eq("campaign_id", campaignId);

  if (error) {
    console.error("[admin-social] campaign row lookup failed:", error.message);

    return SAVE_FAILED;
  }

  const rows = (data ?? []) as Array<{ id: string; status: string }>;

  if (rows.length === 0) {
    return NOT_FOUND;
  }

  let appliedAny = false;

  for (const row of rows) {
    const action = resolveAction(row.status);

    if (!action || !isSocialActionAllowed(row.status as never, action)) {
      continue;
    }

    const { data: updated, error: updateError } = await supabaseAdmin
      .from("social_posts")
      .update({ status: nextStatusForAction(action), updated_at: new Date().toISOString() })
      .eq("id", row.id)
      .eq("status", row.status)
      .select("id");

    if (updateError) {
      console.error("[admin-social] campaign row update failed:", updateError.message);

      continue;
    }

    if (updated && updated.length > 0) {
      appliedAny = true;
    }
  }

  if (!appliedAny) {
    return NOT_ALLOWED;
  }

  revalidateSocialSurfaces();

  return OK;
}

export async function approveSocialCampaign(
  campaignId: string,
  _prevState: SocialActionState,
  _formData: FormData
): Promise<SocialActionState> {
  return applyCampaignAction(campaignId, () => "approve");
}

/**
 * "Reject campaign → rejects/cancels all unpublished platform deliveries"
 * (task section 3): a row still in `pending_review` is REJECTED; a row
 * that already moved on to `approved`/`scheduled` (e.g. X was approved
 * before Threads finished review) is CANCELLED instead — `reject` itself
 * is only a legal transition from `pending_review` (src/social/lifecycle.ts).
 * A row that is already `published`/`rejected`/`cancelled`/`publishing`/
 * `failed` has no resolved action here and is simply left untouched — a
 * PUBLISHED delivery is never rejected/cancelled retroactively (task
 * section 4: successful deliveries are never resent or undone).
 */
export async function rejectSocialCampaign(
  campaignId: string,
  _prevState: SocialActionState,
  _formData: FormData
): Promise<SocialActionState> {
  return applyCampaignAction(campaignId, (status) => {
    if (status === "pending_review") {
      return "reject";
    }

    if (status === "draft" || status === "approved" || status === "scheduled") {
      return "cancel";
    }

    return null;
  });
}
