import Link from "next/link";

import { realMarketplaces } from "@/config/marketplaces";
import {
  ADMIN_SOCIAL_GENERATION_SOURCE_FILTERS,
  ADMIN_SOCIAL_PAGE_SIZE_OPTIONS,
  ADMIN_SOCIAL_PLATFORM_FILTERS,
  ADMIN_SOCIAL_RETRY_FILTERS,
  ADMIN_SOCIAL_SORT_MODES,
  ADMIN_SOCIAL_STATUS_FILTERS,
  type AdminSocialFilters,
  type AdminSocialGenerationSourceFilter,
  type AdminSocialPlatformFilter,
  type AdminSocialRetryFilter,
  type AdminSocialSort,
  type AdminSocialStatusFilter,
} from "@/lib/admin/social/types";

const STATUS_LABELS: Record<AdminSocialStatusFilter, string> = {
  all: "All Statuses",
  draft: "Draft",
  pending_review: "Pending Review",
  approved: "Approved",
  scheduled: "Scheduled",
  publishing: "Publishing",
  published: "Published",
  rejected: "Rejected",
  cancelled: "Cancelled",
  failed: "Failed",
};

const PLATFORM_LABELS: Record<AdminSocialPlatformFilter, string> = {
  all: "All Platforms",
  facebook: "Facebook",
  instagram: "Instagram",
  tiktok: "TikTok",
  telegram: "Telegram",
  x: "X",
  threads: "Threads",
};

const GENERATION_SOURCE_LABELS: Record<AdminSocialGenerationSourceFilter, string> = {
  all: "All Sources",
  manual: "Manual",
  automated: "Automated",
};

const RETRY_LABELS: Record<AdminSocialRetryFilter, string> = {
  all: "All",
  retry_pending: "Retry Pending",
};

const SORT_LABELS: Record<AdminSocialSort, string> = {
  newest: "Newest",
  oldest: "Oldest",
  "scheduled-soonest": "Soonest Scheduled",
  status: "Status",
};

interface AdminSocialFilterFormProps {
  filters: AdminSocialFilters;
}

/**
 * A plain GET form — no client JavaScript, no hidden `page` field (so every
 * submit resets to page 1), same philosophy as every other admin filter
 * form (src/components/admin/deals/AdminDealFilterForm.tsx and friends).
 * `dealId` (the unlisted /admin/deals integration param) is intentionally
 * NOT a field here — see src/lib/admin/social/types.ts's own doc comment.
 */
export function AdminSocialFilterForm({ filters }: AdminSocialFilterFormProps) {
  return (
    <form
      method="get"
      action="/admin/social"
      className="grid grid-cols-2 gap-3 rounded-xl border border-line bg-surface p-4 sm:grid-cols-3 lg:grid-cols-8 lg:items-end"
    >
      <div className="col-span-2 sm:col-span-1">
        <label htmlFor="admin-social-q" className="mb-1 block text-xs font-medium text-ink-500">
          Search
        </label>
        <input
          id="admin-social-q"
          name="q"
          type="search"
          defaultValue={filters.query}
          placeholder="Product title, caption, marketplace…"
          className="h-10 w-full rounded-lg border border-line bg-surface px-3 text-sm text-ink-900"
        />
      </div>

      <div>
        <label htmlFor="admin-social-status" className="mb-1 block text-xs font-medium text-ink-500">
          Status
        </label>
        <select
          id="admin-social-status"
          name="status"
          defaultValue={filters.status}
          className="h-10 w-full rounded-lg border border-line bg-surface px-2 text-sm text-ink-900"
        >
          {ADMIN_SOCIAL_STATUS_FILTERS.map((value) => (
            <option key={value} value={value}>
              {STATUS_LABELS[value]}
            </option>
          ))}
        </select>
      </div>

      <div>
        <label htmlFor="admin-social-platform" className="mb-1 block text-xs font-medium text-ink-500">
          Platform
        </label>
        <select
          id="admin-social-platform"
          name="platform"
          defaultValue={filters.platform}
          className="h-10 w-full rounded-lg border border-line bg-surface px-2 text-sm text-ink-900"
        >
          {ADMIN_SOCIAL_PLATFORM_FILTERS.map((value) => (
            <option key={value} value={value}>
              {PLATFORM_LABELS[value]}
            </option>
          ))}
        </select>
      </div>

      <div>
        <label htmlFor="admin-social-generation-source" className="mb-1 block text-xs font-medium text-ink-500">
          Generation Source
        </label>
        <select
          id="admin-social-generation-source"
          name="generationSource"
          defaultValue={filters.generationSource}
          className="h-10 w-full rounded-lg border border-line bg-surface px-2 text-sm text-ink-900"
        >
          {ADMIN_SOCIAL_GENERATION_SOURCE_FILTERS.map((value) => (
            <option key={value} value={value}>
              {GENERATION_SOURCE_LABELS[value]}
            </option>
          ))}
        </select>
      </div>

      <div>
        <label htmlFor="admin-social-retry" className="mb-1 block text-xs font-medium text-ink-500">
          Retry
        </label>
        <select
          id="admin-social-retry"
          name="retry"
          defaultValue={filters.retry}
          className="h-10 w-full rounded-lg border border-line bg-surface px-2 text-sm text-ink-900"
        >
          {ADMIN_SOCIAL_RETRY_FILTERS.map((value) => (
            <option key={value} value={value}>
              {RETRY_LABELS[value]}
            </option>
          ))}
        </select>
      </div>

      <div>
        <label htmlFor="admin-social-marketplace" className="mb-1 block text-xs font-medium text-ink-500">
          Marketplace
        </label>
        <select
          id="admin-social-marketplace"
          name="marketplace"
          defaultValue={filters.marketplaceSlug ?? ""}
          className="h-10 w-full rounded-lg border border-line bg-surface px-2 text-sm text-ink-900"
        >
          <option value="">All Marketplaces</option>
          {realMarketplaces.map((marketplace) => (
            <option key={marketplace.id} value={marketplace.id}>
              {marketplace.label}
            </option>
          ))}
        </select>
      </div>

      <div>
        <label htmlFor="admin-social-sort" className="mb-1 block text-xs font-medium text-ink-500">
          Sort By
        </label>
        <select
          id="admin-social-sort"
          name="sort"
          defaultValue={filters.sort}
          className="h-10 w-full rounded-lg border border-line bg-surface px-2 text-sm text-ink-900"
        >
          {ADMIN_SOCIAL_SORT_MODES.map((value) => (
            <option key={value} value={value}>
              {SORT_LABELS[value]}
            </option>
          ))}
        </select>
      </div>

      <div>
        <label htmlFor="admin-social-page-size" className="mb-1 block text-xs font-medium text-ink-500">
          Page Size
        </label>
        <select
          id="admin-social-page-size"
          name="pageSize"
          defaultValue={filters.pageSize}
          className="h-10 w-full rounded-lg border border-line bg-surface px-2 text-sm text-ink-900"
        >
          {ADMIN_SOCIAL_PAGE_SIZE_OPTIONS.map((size) => (
            <option key={size} value={size}>
              {size} / page
            </option>
          ))}
        </select>
      </div>

      <div className="col-span-2 flex items-center gap-3 sm:col-span-3 lg:col-span-8">
        <button
          type="submit"
          className="inline-flex h-10 items-center justify-center rounded-lg bg-brand-500 px-5 text-sm font-semibold text-white hover:bg-brand-600"
        >
          Apply Filters
        </button>
        <Link href="/admin/social" className="text-sm font-semibold text-ink-500 hover:text-ink-900">
          Clear Filters
        </Link>
      </div>
    </form>
  );
}
