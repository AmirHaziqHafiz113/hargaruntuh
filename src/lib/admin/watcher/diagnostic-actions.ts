"use server";

/**
 * "Inspect Watch Page" admin action — diagnoses why a real watch-target
 * candidate (e.g. a Senheng deal hub) is or isn't producing product
 * signals, WITHOUT changing anything: no discovered_pages row is read or
 * written, no fingerprint is touched, no watch target is flipped to
 * not_watchable. Calls requireAdmin() first, same as every other admin
 * Server Action — the (protected) route group's layout gates the PAGE, but
 * a Server Action is its own entry point.
 */

import { listWebCrawlSourcesForHostname } from "@/lib/admin/retailers/discovery-queries";
import { requireAdmin } from "@/lib/auth/admin";
import { inspectWatchPage } from "@/watcher/inspect-watch-page";

import { type WatchPageDiagnosticActionState } from "./diagnostic-types";

const INVALID_URL: WatchPageDiagnosticActionState = { status: "error", message: "Enter a valid page URL to inspect." };

export async function inspectWatchPageAction(
  _prevState: WatchPageDiagnosticActionState,
  formData: FormData
): Promise<WatchPageDiagnosticActionState> {
  await requireAdmin();

  const rawUrl = formData.get("url");

  if (typeof rawUrl !== "string" || rawUrl.trim().length === 0) {
    return INVALID_URL;
  }

  const result = await inspectWatchPage(rawUrl.trim());

  if (result.status !== "ok" || !result.qualification.watchable) {
    return { status: "ok", result, watchTargetSources: [] };
  }

  let hostname: string | null = null;

  try {
    hostname = new URL(result.finalUrl).hostname;
  } catch {
    hostname = null;
  }

  const watchTargetSources = hostname ? await listWebCrawlSourcesForHostname(hostname) : [];

  return { status: "ok", result, watchTargetSources };
}
