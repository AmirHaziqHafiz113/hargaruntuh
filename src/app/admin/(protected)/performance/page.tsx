import type { Metadata } from "next";

import { AdminPerformancePanel } from "@/components/admin/performance/AdminPerformancePanel";
import { AdminCard } from "@/components/admin/ui/AdminCard";
import { AdminPageHeader } from "@/components/admin/ui/AdminPageHeader";
import { getPerformanceReport } from "@/performance/service";

export const metadata: Metadata = {
  title: "Admin — Performance Intelligence",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

export default async function AdminPerformancePage() {
  const report = await getPerformanceReport();

  return (
    <div className="space-y-6">
      <AdminPageHeader
        title="Performance Intelligence"
        description="What people actually click, which posts, angles, platforms and categories are associated with more clicks, and what the evidence does and does not support. Click intelligence only — Cheapskit receives no impression, purchase or revenue data. Observe and recommend; nothing here changes any rule."
      />
      {report ? (
        <AdminPerformancePanel report={report} />
      ) : (
        <AdminCard title="Not available">
          <p className="text-sm text-ink-600">The performance data could not be loaded right now. Nothing was changed; try again shortly.</p>
        </AdminCard>
      )}
    </div>
  );
}
