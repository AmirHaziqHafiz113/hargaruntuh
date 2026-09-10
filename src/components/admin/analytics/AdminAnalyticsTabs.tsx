import Link from "next/link";

import { buildAdminAnalyticsTabHref } from "@/lib/admin/analytics/filters";
import { ADMIN_ANALYTICS_TABS, type AdminAnalyticsTab } from "@/lib/admin/analytics/types";
import type { RawSearchParams } from "@/lib/admin/query";
import { cn } from "@/lib/utils";

const TAB_LABELS: Record<AdminAnalyticsTab, string> = {
  overview: "Overview",
  products: "Products",
  deals: "Deals",
  sources: "Sources",
  campaigns: "Campaigns",
};

interface AdminAnalyticsTabsProps {
  activeTab: AdminAnalyticsTab;
  searchParams: RawSearchParams;
}

/**
 * Admin IA cleanup, section 5C: plain server-rendered links (no client JS,
 * matches AdminAnalyticsFilterBar's own GET-form convention) — `?tab=`
 * state, so tabs are linkable and browser back/forward work. Switching
 * tabs preserves every other filter already in the URL (see
 * buildAdminAnalyticsTabHref).
 */
export function AdminAnalyticsTabs({ activeTab, searchParams }: AdminAnalyticsTabsProps) {
  return (
    <nav aria-label="Analytics sections" className="flex flex-wrap gap-1 border-b border-line">
      {ADMIN_ANALYTICS_TABS.map((tab) => {
        const isActive = tab === activeTab;

        return (
          <Link
            key={tab}
            href={buildAdminAnalyticsTabHref(searchParams, tab)}
            aria-current={isActive ? "page" : undefined}
            className={cn(
              "inline-flex h-9 items-center justify-center border-b-2 px-3 text-sm font-semibold",
              isActive
                ? "border-brand-500 text-brand-600"
                : "border-transparent text-ink-500 hover:text-ink-900"
            )}
          >
            {TAB_LABELS[tab]}
          </Link>
        );
      })}
    </nav>
  );
}
