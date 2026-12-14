import type { Metadata } from "next";

import { AdminRetailersPanel } from "@/components/admin/retailers/AdminRetailersPanel";
import { AdminCard } from "@/components/admin/ui/AdminCard";
import { AdminPageHeader } from "@/components/admin/ui/AdminPageHeader";
import { getRetailerReport } from "@/retailers/service";

export const metadata: Metadata = {
  title: "Admin — Retailers",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

export default async function AdminRetailersPage() {
  const report = await getRetailerReport();

  return (
    <div className="space-y-6">
      <AdminPageHeader
        title="Retailers"
        description="The Malaysian retailer universe: what each retailer can provide, how it is acquired, how healthy it is, how many products have independent prices from several retailers, and where the cheapest offer is not the monetizable one. Read-only; nothing is probed or enabled from here."
      />
      {report ? (
        <AdminRetailersPanel report={report} />
      ) : (
        <AdminCard title="Not available">
          <p className="text-sm text-ink-600">Retailer data could not be loaded right now. Nothing was changed.</p>
        </AdminCard>
      )}
    </div>
  );
}
