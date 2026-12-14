import type { Metadata } from "next";

import { AdminIntelligencePanel } from "@/components/admin/intelligence/AdminIntelligencePanel";
import { AdminPageHeader } from "@/components/admin/ui/AdminPageHeader";
import { getAdminIntelligencePageData } from "@/lib/admin/intelligence/queries";

export const metadata: Metadata = {
  title: "Admin — Price Intelligence",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

export default async function AdminIntelligencePage({ searchParams }: { searchParams: Promise<{ listing?: string }> }) {
  const { listing } = await searchParams;
  const data = await getAdminIntelligencePageData(listing);

  return (
    <div className="space-y-6">
      <AdminPageHeader
        title="Price Intelligence"
        description="What Cheapskit knows about a product's price: its own history, stored retailer observations, the fused reference price and why an automated deal was or was not considered safe. All figures are deterministic."
      />
      <AdminIntelligencePanel data={data} />
    </div>
  );
}
