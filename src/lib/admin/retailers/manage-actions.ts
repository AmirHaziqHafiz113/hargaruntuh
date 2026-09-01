"use server";

/**
 * "Manage" retailer admin actions (Part C/D, Step 0 Part 8/9) — update
 * details, deactivate/reactivate, and watch-target disable/reactivate.
 * Same split as every other admin action in this codebase: requireAdmin()
 * here, resolution + writes delegated to src/operations/retailers/update.ts,
 * src/operations/retailers/scan.ts, and src/watcher/watch-target-admin.ts.
 *
 * Step 0 Part 8/9: "Admin should NOT need to click another button
 * afterward" — a rootUrl edit or an archived-retailer restore both trigger
 * scanRetailerForDeals (the SAME single orchestration Scan Now/Add Retailer
 * use, Part 1/3 — never a second, competing rescan path) synchronously,
 * awaited within this same action, so by the time the admin sees "Retailer
 * updated"/"Retailer reactivated" the rescan has already happened (or
 * degraded gracefully — a scan failure here is reported alongside the
 * update, but the update itself is never rolled back for it, same "AI is
 * an enhancement" posture as everywhere else).
 *
 * Every mutation calls BOTH revalidatePath (so a subsequent navigation
 * sees fresh data) AND next/cache's refresh() (so the CURRENTLY-mounted
 * /admin/sources page updates immediately, without a manual browser
 * reload — see src/lib/admin/retailers/actions.ts's own doc for why
 * revalidatePath alone is not sufficient on an always-dynamic page).
 */

import { refresh, revalidatePath } from "next/cache";

import { isValidUuid } from "@/lib/admin/imports/validation";
import { requireAdmin } from "@/lib/auth/admin";
import { scanRetailerForDeals } from "@/operations/retailers/scan";
import { setRetailerActive, updateRetailer } from "@/operations/retailers/update";
import { disableWatchTarget, reactivateWatchTarget } from "@/watcher/watch-target-admin";

import type { SetRetailerActiveActionState, UpdateRetailerActionState, WatchTargetActionState } from "./manage-types";

const NOT_FOUND: UpdateRetailerActionState = { status: "error", message: "Source not found." };
const NOT_WEB_CRAWL: UpdateRetailerActionState = { status: "error", message: "This source is not a website source." };
const INVALID_CONFIG: UpdateRetailerActionState = {
  status: "error",
  message: "This source's website configuration is incomplete.",
};
const GENERIC_ERROR: UpdateRetailerActionState = { status: "error", message: "Could not update this retailer. Please try again." };

function revalidateSources(sourceId: string): void {
  revalidatePath("/admin");
  revalidatePath("/admin/sources");
  revalidatePath(`/admin/sources/${sourceId}/discovery`);
  refresh();
}

/** Short, safe suffix describing a rescan's outcome — never a raw error, matching every other action's "no raw DB errors to Admin" rule. */
function describeRescanOutcome(outcome: Awaited<ReturnType<typeof scanRetailerForDeals>>): string {
  if (outcome.status === "ok") {
    return ` Rescanned: ${outcome.result.candidatesAnalyzed} pages analyzed, ${outcome.result.dealPagesRegistered} deal page${outcome.result.dealPagesRegistered === 1 ? "" : "s"} registered.`;
  }

  if (outcome.status === "ai_unavailable") {
    return " Rescan ran, but automatic AI scanning could not complete — you can retry with Scan Now.";
  }

  return " Automatic rescan could not complete — you can retry with Scan Now.";
}

export async function updateRetailerAction(
  sourceId: string,
  _prevState: UpdateRetailerActionState,
  formData: FormData
): Promise<UpdateRetailerActionState> {
  await requireAdmin();

  if (!isValidUuid(sourceId)) {
    return NOT_FOUND;
  }

  const rawName = formData.get("name");
  const rawRootUrl = formData.get("rootUrl");
  const rootUrlProvided = typeof rawRootUrl === "string" && rawRootUrl.trim().length > 0;

  const outcome = await updateRetailer({
    dataSourceId: sourceId,
    name: typeof rawName === "string" && rawName.trim().length > 0 ? rawName : undefined,
    rootUrl: rootUrlProvided ? rawRootUrl : undefined,
  });

  switch (outcome.status) {
    case "not_found":
      return NOT_FOUND;
    case "not_web_crawl":
      return NOT_WEB_CRAWL;
    case "invalid_configuration":
      return INVALID_CONFIG;
    case "invalid":
      return { status: "error", message: outcome.reason };
    case "error":
      return GENERIC_ERROR;
    case "ok": {
      const demotedSuffix =
        outcome.demotedWatchTargets > 0
          ? ` ${outcome.demotedWatchTargets} watch target${outcome.demotedWatchTargets === 1 ? "" : "s"} outside the new scope stopped being watched (history preserved).`
          : "";

      // Part 9: a rootUrl change re-triggers the SAME scan orchestration
      // Add Retailer/Scan Now use — the admin never has to click a
      // separate button afterward. A name-only edit never rescans (no
      // scope change to reassess).
      const rescanSuffix = rootUrlProvided ? describeRescanOutcome(await scanRetailerForDeals(sourceId)) : "";

      revalidateSources(sourceId);

      return { status: "ok", message: `Retailer updated.${demotedSuffix}${rescanSuffix}` };
    }
  }
}

async function performSetActive(sourceId: string, isActive: boolean): Promise<SetRetailerActiveActionState> {
  await requireAdmin();

  if (!isValidUuid(sourceId)) {
    return { status: "error", message: "Source not found." };
  }

  const outcome = await setRetailerActive(sourceId, isActive);

  if (outcome.status === "not_found") {
    return { status: "error", message: "Source not found." };
  }

  if (outcome.status === "error") {
    return { status: "error", message: "Could not update this retailer. Please try again." };
  }

  // Part 8: restoring an archived retailer must NOT immediately trust
  // stale watcher state — re-run the same scan orchestration so current
  // deal hubs are reassessed before the watcher resumes. Deactivating
  // never scans (there is nothing to reassess when turning monitoring
  // off).
  const rescanSuffix = isActive ? describeRescanOutcome(await scanRetailerForDeals(sourceId)) : "";

  revalidateSources(sourceId);

  return { status: "ok", message: `${isActive ? "Retailer reactivated." : "Retailer deactivated."}${rescanSuffix}` };
}

export async function deactivateRetailerAction(
  sourceId: string,
  _prevState: SetRetailerActiveActionState,
  _formData: FormData
): Promise<SetRetailerActiveActionState> {
  return performSetActive(sourceId, false);
}

export async function reactivateRetailerAction(
  sourceId: string,
  _prevState: SetRetailerActiveActionState,
  _formData: FormData
): Promise<SetRetailerActiveActionState> {
  return performSetActive(sourceId, true);
}

async function performWatchTargetMutation(
  sourceId: string,
  pageId: string,
  mutate: (sourceId: string, pageId: string) => Promise<{ status: "ok" | "not_found" | "error" }>,
  successMessage: string
): Promise<WatchTargetActionState> {
  await requireAdmin();

  if (!isValidUuid(sourceId) || !isValidUuid(pageId)) {
    return { status: "error", message: "Watch target not found." };
  }

  const outcome = await mutate(sourceId, pageId);

  if (outcome.status === "not_found") {
    return { status: "error", message: "Watch target not found." };
  }

  if (outcome.status === "error") {
    return { status: "error", message: "Could not update this watch target. Please try again." };
  }

  revalidateSources(sourceId);

  return { status: "ok", message: successMessage };
}

export async function disableWatchTargetAction(
  sourceId: string,
  pageId: string,
  _prevState: WatchTargetActionState,
  _formData: FormData
): Promise<WatchTargetActionState> {
  return performWatchTargetMutation(sourceId, pageId, disableWatchTarget, "Watch page disabled.");
}

export async function reactivateWatchTargetAction(
  sourceId: string,
  pageId: string,
  _prevState: WatchTargetActionState,
  _formData: FormData
): Promise<WatchTargetActionState> {
  return performWatchTargetMutation(sourceId, pageId, reactivateWatchTarget, "Watch page re-enabled.");
}
