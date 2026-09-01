import type { Metadata } from "next";

import { WatchPageDiagnosticPanel } from "@/components/admin/watcher/WatchPageDiagnosticPanel";
import { AdminPageHeader } from "@/components/admin/ui/AdminPageHeader";
import { requireAdmin } from "@/lib/auth/admin";

export const metadata: Metadata = {
  title: "Watch Page Diagnostic",
  robots: { index: false, follow: false },
};

/**
 * Bounded admin diagnostic ("Inspect Watch Page") — diagnoses why a real
 * deal-hub candidate (e.g. a Senheng /hot-deals/ page) is or isn't
 * producing product signals, before any architecture change (AI, browser
 * automation, retailer-specific parsing). Read-only: see
 * WatchPageDiagnosticPanel and src/watcher/inspect-watch-page.ts's own doc
 * — no discovered_pages row is ever read or written here.
 */
export default async function AdminWatchPageDiagnosticPage() {
  await requireAdmin();

  return (
    <div className="space-y-6">
      <AdminPageHeader
        title="Watch Page Diagnostic"
        description="Inspect one page the way the deal watcher would — read-only, nothing is saved."
      />

      <WatchPageDiagnosticPanel />
    </div>
  );
}
