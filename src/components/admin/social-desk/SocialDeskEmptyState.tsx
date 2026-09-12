import Link from "next/link";

import { formatDateTime } from "@/lib/format";

interface SocialDeskEmptyStateProps {
  monitoredProductCount: number;
  mostRecentQualificationAt: string | null;
}

/** Task section 11: never backfills yesterday's deals just to fill the carousel — an honest empty state instead. */
export function SocialDeskEmptyState({ monitoredProductCount, mostRecentQualificationAt }: SocialDeskEmptyStateProps) {
  return (
    <div className="rounded-xl border border-dashed border-line bg-canvas p-6 text-center">
      <p className="text-sm font-semibold text-ink-700">No new post-worthy deals yet today.</p>
      <p className="mt-1 text-xs text-ink-500">
        Monitoring {monitoredProductCount} active products
        {mostRecentQualificationAt ? ` — most recent qualification ${formatDateTime(mostRecentQualificationAt)}` : ""}.
      </p>
      <div className="mt-3 flex justify-center gap-4 text-xs">
        <Link href="/admin/sources/shopee" className="font-semibold text-brand-600 hover:underline">
          Shopee Intake
        </Link>
        <Link href="/admin/deals" className="font-semibold text-brand-600 hover:underline">
          Active Deals
        </Link>
      </div>
    </div>
  );
}
