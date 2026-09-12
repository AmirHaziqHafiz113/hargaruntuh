import type { Metadata } from "next";

import { ShopeeFreshnessPanel } from "@/components/admin/shopee/ShopeeFreshnessPanel";
import { ShopeeIntakeForm } from "@/components/admin/shopee/ShopeeIntakeForm";
import { ShopeeQueuePanel } from "@/components/admin/shopee/ShopeeQueuePanel";
import { ShopeeRefreshQueuePanel } from "@/components/admin/shopee/ShopeeRefreshQueuePanel";
import { AdminPageHeader } from "@/components/admin/ui/AdminPageHeader";
import { requireAdmin } from "@/lib/auth/admin";
import { loadShopeeRefreshQueueView } from "@/lib/admin/shopee/refresh-queue-view";
import { summarizeShopeeDealFreshness } from "@/shopee/recheck";

export const metadata: Metadata = {
  title: "Shopee Bulk Intake",
  robots: { index: false, follow: false },
};

/**
 * The manual Shopee affiliate-link intake flow. PRIMARY workflow (task:
 * "paste links -> process -> Cheapskit grabs them all -> done"): paste one
 * or many links into the bulk queue, Cheapskit resolves/analyses each
 * automatically and sequentially, and a qualifying deal appears in the
 * EXISTING Admin → Deals Worth Publishing / Social approval surfaces
 * (/admin/deals, /admin/social) — this page never duplicates either.
 *
 * Everything else — deal freshness tracking and the original single-link
 * "Analyse Deal" form — still exists and is still fully wired to the same
 * underlying server actions/analysis engine, just no longer competing with
 * the primary workflow for attention. Both are tucked under one collapsed
 * "Advanced" `<details>` (task section 8: "remove clutter from primary UI"),
 * per the task's own explicit instruction not to delete either.
 *
 * Deliberately NOT the website Retailer Scout (/admin/sources) — no crawler
 * controls, no scheduling, no watch pages. See src/shopee/analyze.ts for
 * the full pipeline, src/shopee/recheck.ts for active-deal revalidation.
 */
export default async function AdminShopeeSourcePage() {
  await requireAdmin();

  // Failure isolation (task: "CHEAPSKIT PRODUCTION STABILITY HARDENING"
  // Part 3/18) — loadShopeeRefreshQueueView already never throws (see its
  // own doc), but summarizeShopeeDealFreshness is a SEPARATE query this
  // page also depends on; a `.catch()` here keeps the primary bulk-intake
  // workflow (ShopeeQueuePanel, ShopeeIntakeForm) rendering even if the
  // freshness summary's own query fails for an unrelated reason — one
  // optional section's failure must never take down this whole page.
  const [freshnessSummary, refreshQueueView] = await Promise.all([
    summarizeShopeeDealFreshness().catch((error) => {
      console.error("[admin-shopee] summarizeShopeeDealFreshness threw unexpectedly:", error);

      return { fresh: 0, due: 0, overdue: 0, deals: [] };
    }),
    loadShopeeRefreshQueueView(),
  ]);

  return (
    <div className="max-w-4xl space-y-6">
      <AdminPageHeader
        title="Shopee Bulk Intake"
        description="Paste Shopee affiliate links, one per line, and click the button. Cheapskit grabs them all automatically — resolving each product, checking whether the discount is genuine, and asking the AI Deal Judge whether it's worth publishing."
      />

      <ShopeeQueuePanel />

      <ShopeeRefreshQueuePanel data={refreshQueueView} />

      <details className="rounded-xl border border-line bg-surface">
        <summary className="cursor-pointer select-none px-5 py-3 text-sm font-semibold text-ink-700 hover:text-ink-900">
          Advanced — deal freshness &amp; manual single-link test
        </summary>
        <div className="space-y-6 border-t border-line p-5">
          <ShopeeFreshnessPanel initialSummary={freshnessSummary} />
          <ShopeeIntakeForm />
        </div>
      </details>
    </div>
  );
}
