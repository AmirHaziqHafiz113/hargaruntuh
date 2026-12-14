import type { Metadata } from "next";
import Link from "next/link";

import { AdminDiscoveryPanel } from "@/components/admin/discovery/AdminDiscoveryPanel";
import { AdminCard } from "@/components/admin/ui/AdminCard";
import { AdminPageHeader } from "@/components/admin/ui/AdminPageHeader";
import { getAdminDiscoveryPageData } from "@/lib/admin/discovery/queries";

export const metadata: Metadata = {
  title: "Admin — Smart Discovery",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

export default async function AdminDiscoveryPage() {
  const data = await getAdminDiscoveryPageData();

  return (
    <div className="space-y-6">
      <AdminPageHeader
        title="Smart Discovery"
        description="What the daily Shopee run will search next, why, and how past searches performed. Discovery only chooses WHAT to search — the existing verification pipeline still decides whether anything is a real deal."
      />
      {data.status === "unavailable" ? (
        <AdminCard title="Not available">
          <p className="text-sm text-ink-600">
            The discovery tables are not available (migration 0032 may not be applied). Scheduled runs keep using the configured keyword.
          </p>
        </AdminCard>
      ) : (
        <AdminDiscoveryPanel data={data} />
      )}
      <p className="text-xs text-ink-500">
        Run results link to <Link className="underline" href="/admin/imports">Imports</Link>.
      </p>
    </div>
  );
}
