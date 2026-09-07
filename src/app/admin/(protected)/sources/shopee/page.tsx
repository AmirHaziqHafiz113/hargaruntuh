import type { Metadata } from "next";

import { ShopeeFreshnessPanel } from "@/components/admin/shopee/ShopeeFreshnessPanel";
import { ShopeeIntakeForm } from "@/components/admin/shopee/ShopeeIntakeForm";
import { ShopeeQueuePanel } from "@/components/admin/shopee/ShopeeQueuePanel";
import { AdminPageHeader } from "@/components/admin/ui/AdminPageHeader";
import { requireAdmin } from "@/lib/auth/admin";
import { summarizeShopeeDealFreshness } from "@/shopee/recheck";

export const metadata: Metadata = {
  title: "Shopee Affiliate Intake",
  robots: { index: false, follow: false },
};

/**
 * The manual Shopee affiliate-link intake flow: paste one link (or many —
 * see ShopeeQueuePanel), Cheapskit resolves/analyses each, and a qualifying
 * deal appears in the EXISTING Admin → Deals Worth Publishing / Social
 * approval surfaces (/admin/deals, /admin/social) — this page never
 * duplicates either.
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
        title="Shopee Affiliate Intake"
        description="Paste a Shopee affiliate link. Cheapskit resolves the product, checks whether the discount is genuine, and asks the AI Deal Judge whether it's worth publishing."
      />

      <ShopeeIntakeForm />

      <ShopeeQueuePanel />

      <ShopeeFreshnessPanel initialSummary={freshnessSummary} />
    </div>
  );
}
