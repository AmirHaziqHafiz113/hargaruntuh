"use server";

/**
 * Read-only server function backing the "Manage" panel's Watch Targets
 * list (Part D READ). Not a route/page — called directly from the client
 * "Manage" panel like a Server Action, gated by requireAdmin() same as
 * every mutation in this admin area.
 */

import { isValidUuid } from "@/lib/admin/imports/validation";
import { requireAdmin } from "@/lib/auth/admin";
import { listWatchTargets } from "@/watcher/watch-target-admin";

export interface AdminWatchTargetRow {
  pageId: string;
  url: string;
  lastCheckedAt: string | null;
  lastChangedAt: string | null;
}

export type ListWatchTargetsForAdminResult = { status: "ok"; targets: AdminWatchTargetRow[] } | { status: "error" };

export async function listWatchTargetsForAdmin(sourceId: string): Promise<ListWatchTargetsForAdminResult> {
  await requireAdmin();

  if (!isValidUuid(sourceId)) {
    return { status: "error" };
  }

  const result = await listWatchTargets(sourceId);

  if (result.status !== "ok") {
    return { status: "error" };
  }

  return {
    status: "ok",
    targets: result.targets.map((target) => ({
      pageId: target.id,
      url: target.url,
      lastCheckedAt: target.lastCheckedAt,
      lastChangedAt: target.watchLastChangedAt,
    })),
  };
}
