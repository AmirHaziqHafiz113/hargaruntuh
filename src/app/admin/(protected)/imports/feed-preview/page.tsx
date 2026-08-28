import type { Metadata } from "next";

import { AdminFeedPreviewForm } from "@/components/admin/imports/AdminFeedPreviewForm";

export const metadata: Metadata = {
  title: "Admin Feed Preview",
  robots: { index: false, follow: false },
};

/**
 * Admin-only, PREVIEW-ONLY workflow for a Shopee product feed file (CSV,
 * TSV, JSON, or NDJSON): upload -> detect headers -> map columns -> dry-run
 * against the existing Shopee normalizer/validator -> show what would be
 * accepted/rejected. See src/operations/imports/feed-preview.ts's own doc
 * for the full list of things this deliberately never does (no file
 * persistence, no import_runs row, no database writes of any kind, no live
 * Shopee request).
 *
 * Protection is inherited from the (protected) route group's layout
 * (requireAdmin() + `dynamic = "force-dynamic"`) -- same as every other page
 * under /admin. Not linked from the admin nav (src/config/admin-nav.ts):
 * this is a narrow, occasional operational tool for when a real Shopee feed
 * sample arrives, not a regular section of the admin area — reachable by
 * direct URL for an admin who knows it exists.
 */
export default function AdminFeedPreviewPage() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold text-ink-900">Feed Preview (Shopee)</h1>
        <p className="mt-1 text-sm text-ink-500">
          Muat naik contoh fail feed Shopee untuk pratonton sahaja — tiada data ditulis ke pangkalan data.
        </p>
      </div>

      <AdminFeedPreviewForm />
    </div>
  );
}
