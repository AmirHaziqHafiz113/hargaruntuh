"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

/**
 * Small, generic "realtime foundation" component (deal-watcher task item
 * 10: "Admin can automatically update watcher/import status without
 * manual browser refresh").
 *
 * Audit finding this exists to address: this project does not use Supabase
 * Realtime anywhere today (no `.channel()`/`postgres_changes` subscription
 * exists in the codebase), and enabling it requires a Supabase-project-side
 * step (turning on logical replication for the relevant tables) that
 * cannot be verified or performed from this repository alone. Per the
 * task's own explicit fallback ("If full realtime UI is more work than
 * appropriate, build a small reusable status subscription/polling
 * component"), this is that component: a periodic `router.refresh()`,
 * which re-runs the enclosing Server Component's data fetch and re-renders
 * with fresh props — no client-side state of its own, no new API route.
 *
 * Deliberately generic and reusable — not watcher-specific, not tied to
 * any one table — so any admin page showing state that changes in the
 * background (an import run, a future watcher status) can opt in with one
 * line. Pauses while the tab is hidden (`document.visibilityState`) so a
 * backgrounded tab never spends refresh cycles for nothing.
 *
 * Prefer Supabase Realtime over this once logical replication is confirmed
 * enabled for the tables involved — this component is intentionally the
 * SMALLER, zero-additional-infrastructure step, not a replacement for it.
 */
export interface AdminAutoRefreshProps {
  /** Seconds between refreshes while the tab is visible. Keep conservative — this refreshes the WHOLE page's server data, not a lightweight status ping. */
  intervalSeconds: number;
}

export function AdminAutoRefresh({ intervalSeconds }: AdminAutoRefreshProps) {
  const router = useRouter();

  useEffect(() => {
    const intervalMs = Math.max(1, intervalSeconds) * 1000;

    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        router.refresh();
      }
    }, intervalMs);

    return () => window.clearInterval(id);
  }, [router, intervalSeconds]);

  return null;
}
