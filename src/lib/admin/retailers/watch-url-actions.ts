"use server";

/**
 * "Add Watch URL" admin action for /admin/sources (Watcher V2/V3 follow-up).
 * Calls requireAdmin() first — the (protected) route group's layout gates
 * the PAGE, but a Server Action is its own entry point. Everything else is
 * delegated to src/watcher/register-watch-url.ts, which owns loading the
 * source, verifying the URL with one real fetch, and persisting it; this
 * file only translates its typed result into display text.
 */

import { revalidatePath } from "next/cache";

import { isValidUuid } from "@/lib/admin/imports/validation";
import { requireAdmin } from "@/lib/auth/admin";
import { registerWatchUrl, type RegisterWatchUrlResult } from "@/watcher/register-watch-url";

import type { AddWatchUrlActionState } from "./watch-url-types";

const NOT_FOUND: AddWatchUrlActionState = { status: "error", message: "Source not found." };
const NOT_WEB_CRAWL: AddWatchUrlActionState = { status: "error", message: "This source is not a website source." };
const SOURCE_INACTIVE: AddWatchUrlActionState = { status: "error", message: "This source is inactive." };
const INVALID_CONFIG: AddWatchUrlActionState = {
  status: "error",
  message: "This source's website configuration is incomplete.",
};
const INVALID_URL: AddWatchUrlActionState = { status: "error", message: "Enter a valid page URL to add." };
const GENERIC_ERROR: AddWatchUrlActionState = { status: "error", message: "Could not add this watch URL. Please try again." };

function mapOutcome(outcome: RegisterWatchUrlResult): AddWatchUrlActionState {
  switch (outcome.status) {
    case "source_not_found":
      return NOT_FOUND;
    case "unsupported_source_type":
      return NOT_WEB_CRAWL;
    case "source_inactive":
      return SOURCE_INACTIVE;
    case "invalid_configuration":
      return INVALID_CONFIG;
    case "invalid_url":
      return { status: "error", message: `Invalid URL: ${outcome.reason}` };
    case "out_of_scope":
      return { status: "error", message: `That URL isn't part of this source's website (${outcome.reason}).` };
    case "fetch_failed":
      return {
        status: "error",
        message: `Couldn't fetch that page: ${outcome.reason}${outcome.httpStatus ? ` (HTTP ${outcome.httpStatus})` : ""}.`,
      };
    case "not_watchable":
      return { status: "error", message: `This page isn't a watchable deal hub: ${outcome.reason}` };
    case "error":
      return GENERIC_ERROR;
    case "registered":
      return { status: "ok", created: outcome.created, promoted: outcome.promoted };
  }
}

/**
 * Shared by both entry points into "Add Watch URL": the Sources table's own
 * form (sourceId known up front, bound into the action) and the Watch
 * Diagnostic's "Add to Watcher" form (sourceId chosen from a list of
 * hostname-matching sources at submit time, task item 7) — one verification
 * + persistence path, never duplicated.
 */
async function performAddWatchUrl(sourceId: string, rawUrl: string): Promise<AddWatchUrlActionState> {
  if (!isValidUuid(sourceId)) {
    return NOT_FOUND;
  }

  if (rawUrl.trim().length === 0) {
    return INVALID_URL;
  }

  const outcome = await registerWatchUrl({ dataSourceId: sourceId, rawUrl: rawUrl.trim() });

  if (outcome.status === "registered") {
    revalidatePath("/admin/sources");
    revalidatePath(`/admin/sources/${sourceId}/discovery`);
  }

  return mapOutcome(outcome);
}

export async function addWatchUrlAction(
  sourceId: string,
  _prevState: AddWatchUrlActionState,
  formData: FormData
): Promise<AddWatchUrlActionState> {
  await requireAdmin();

  const rawUrl = formData.get("url");

  if (typeof rawUrl !== "string") {
    return INVALID_URL;
  }

  return performAddWatchUrl(sourceId, rawUrl);
}

/**
 * "Add to Watcher" from the Watch Diagnostic (task item 7) — the source is
 * chosen by the admin from a hostname-matching list at submit time rather
 * than known up front, so both `sourceId` and `url` come from `formData`
 * instead of a bound argument.
 */
export async function addWatchUrlFromDiagnosticAction(
  _prevState: AddWatchUrlActionState,
  formData: FormData
): Promise<AddWatchUrlActionState> {
  await requireAdmin();

  const sourceId = formData.get("sourceId");
  const rawUrl = formData.get("url");

  if (typeof sourceId !== "string" || sourceId.length === 0) {
    return NOT_FOUND;
  }

  if (typeof rawUrl !== "string") {
    return INVALID_URL;
  }

  return performAddWatchUrl(sourceId, rawUrl);
}
