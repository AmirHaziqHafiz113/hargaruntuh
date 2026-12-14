import type { Metadata } from "next";

import { AdminMarketingPanel } from "@/components/admin/marketing/AdminMarketingPanel";
import { AdminPageHeader } from "@/components/admin/ui/AdminPageHeader";
import { getMarketingDeskData } from "@/lib/admin/marketing/queries";

export const metadata: Metadata = {
  title: "Admin — Marketing Desk",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

export default async function AdminMarketingPage({ searchParams }: { searchParams: Promise<{ reply?: string }> }) {
  const { reply } = await searchParams;
  const data = await getMarketingDeskData();

  return (
    <div className="space-y-6">
      <AdminPageHeader
        title="Marketing Desk"
        description="Which verified deals are worth promoting, why, and exactly what X and Threads would say. Decisions are deterministic and recomputed from stored evidence on every view; AI only phrases copy for deals that already passed. Nothing here publishes."
      />
      <AdminMarketingPanel data={data} replyText={reply?.slice(0, 280) ?? ""} />
    </div>
  );
}
