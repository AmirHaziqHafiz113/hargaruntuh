import type { Metadata } from "next";

import { ShopeeFreshnessPanel } from "@/components/admin/shopee/ShopeeFreshnessPanel";
import { ShopeeIntakeForm } from "@/components/admin/shopee/ShopeeIntakeForm";
import { ShopeeQueuePanel } from "@/components/admin/shopee/ShopeeQueuePanel";
import { AdminPageHeader } from "@/components/admin/ui/AdminPageHeader";
import { requireAdmin } from "@/lib/auth/admin";
import { summarizeShopeeDealFreshness } from "@/shopee/recheck";

export const metadata: Metadata = {
  title: "Shopee Bulk Intake",
  robots: { index: false, follow: false },
};

/**
 * The manual Shopee affiliate-link intake flow. PRIMARY workflow (task:
 * "make bulk intake the primary Shopee UI"): paste one or many links into
 * the bulk queue, Cheapskit resolves/analyses each sequentially, and a
 * qualifying deal appears in the EXISTING Admin → Deals Worth Publishing /
 * Social approval surfaces (/admin/deals, /admin/social) — this page never
 * duplicates either.
 *
 * The original single-link "Analyse Deal" form (ShopeeIntakeForm) still
 * exists and is still fully wired to the same underlying server
 * actions/analysis engine — it's just no longer the primary UI. It's tucked
 * under a collapsed "Advanced / Manual Test" `<details>` for debugging a
 * single link in isolation, per the task's own explicit instruction not to
 * delete it.
 *
 * Deliberately NOT the website Retailer Scout (/admin/sources) — no crawler
 * controls, no scheduling, no watch pages. See src/shopee/analyze.ts for
 * the full pipeline, src/shopee/recheck.ts for active-deal revalidation.
 */
export default async function AdminShopeeSourcePage() {
  await requireAdmin();

  const freshnessSummary = await summarizeShopeeDealFreshness();

  return (
    <div className="max-w-4xl space-y-6">
      <AdminPageHeader
        title="Shopee Bulk Intake"
        description="Paste Shopee affiliate links, one per line, and process the queue. Cheapskit resolves each product, checks whether the discount is genuine, and asks the AI Deal Judge whether it's worth publishing."
      />

      <ShopeeQueuePanel />

      <ShopeeFreshnessPanel initialSummary={freshnessSummary} />

      <details className="rounded-xl border border-line bg-surface">
        <summary className="cursor-pointer select-none px-5 py-3 text-sm font-semibold text-ink-700 hover:text-ink-900">
          Advanced / Manual Test — analyse a single link
        </summary>
        <div className="border-t border-line p-5">
          <ShopeeIntakeForm />
        </div>
      </details>
    </div>
  );
}
